/**
 * Transforms Anthropic Messages SSE stream into OpenAI Responses API SSE stream.
 *
 * Anthropic SSE events:
 *   message_start
 *   content_block_start (text | thinking | tool_use)
 *   content_block_delta (text_delta | thinking_delta | input_json_delta)
 *   content_block_stop
 *   message_delta
 *   message_stop
 *
 * Responses API SSE events:
 *   response.created
 *   response.output_item.added
 *   response.content_part.added
 *   response.output_text.delta
 *   response.reasoning_summary.delta (if thinking)
 *   response.function_call_arguments.delta
 *   response.completed
 */

let _counter = 0;
function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${String(++_counter).padStart(3, '0')}`;
}

export function streamAnthropicToResponses(
  anthStream: ReadableStream,
  model: string,
): ReadableStream {
  const responseId = uid('resp');
  const created_at = Math.floor(Date.now() / 1000);

  const enqueueSSE = (
    controller: ReadableStreamDefaultController,
    eventType: string,
    data: any,
  ) => {
    const encoder = new TextEncoder();
    controller.enqueue(encoder.encode(`event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`));
  };

  return new ReadableStream({
    async start(controller) {
      let hasSentCreated = false;
      let hasCurrentItem = false;
      let currentItemId = uid('msg');
      let currentItemType: 'message' | 'reasoning' | 'function_call' = 'message';
      let textBuffer = '';
      let thinkingBuffer = '';
      let hasStartedThinkingItem = false;
      let hasStartedTextPart = false;
      let toolCallName = '';
      let toolCallId = '';
      let toolCallArgs = '';
      let stopReason: string | null = null;
      let lastUsage: any = null;

      function ensureCreated() {
        if (!hasSentCreated) {
          hasSentCreated = true;
          enqueueSSE(controller, 'response.created', {
            type: 'response.created',
            response_id: responseId,
            response: {
              id: responseId,
              object: 'response',
              created_at,
              model,
              status: 'in_progress',
              output: [],
              usage: null,
            },
          });
        }
      }

      function startTextItem() {
        ensureCreated();
        if (!hasCurrentItem) {
          hasCurrentItem = true;
          currentItemType = 'message';
          currentItemId = uid('msg');
          enqueueSSE(controller, 'response.output_item.added', {
            type: 'response.output_item.added',
            item: {
              id: currentItemId,
              type: 'message',
              status: 'in_progress',
              role: 'assistant',
              content: [],
            },
          });
        }
        if (!hasStartedTextPart) {
          hasStartedTextPart = true;
          enqueueSSE(controller, 'response.content_part.added', {
            type: 'response.content_part.added',
            part: { type: 'output_text', text: '', annotations: [] },
            index: 0,
          });
        }
      }

      function startReasoningItem() {
        ensureCreated();

        // Finish any previous item
        finishCurrentItem();

        hasCurrentItem = true;
        hasStartedThinkingItem = true;
        currentItemType = 'reasoning';
        currentItemId = uid('rs');

        enqueueSSE(controller, 'response.output_item.added', {
          type: 'response.output_item.added',
          item: {
            id: currentItemId,
            type: 'reasoning',
            status: 'in_progress',
            summary: [],
          },
        });
      }

      function startToolUseItem(name: string, id: string) {
        ensureCreated();

        finishCurrentItem();

        hasCurrentItem = true;
        currentItemType = 'function_call';
        currentItemId = uid('fc');
        toolCallName = name;
        toolCallId = id;
        toolCallArgs = '';

        enqueueSSE(controller, 'response.output_item.added', {
          type: 'response.output_item.added',
          item: {
            id: currentItemId,
            type: 'function_call',
            name,
            call_id: id,
            arguments: '',
            status: 'in_progress',
          },
        });
      }

      function finishCurrentItem() {
        if (!hasCurrentItem) return;

        if (currentItemType === 'message' && hasStartedTextPart) {
          // End text part
          if (textBuffer) {
            enqueueSSE(controller, 'response.output_text.done', {
              type: 'response.output_text.done',
              text: textBuffer,
              index: 0,
            });
          }
          enqueueSSE(controller, 'response.content_part.done', {
            type: 'response.content_part.done',
            index: 0,
          });

          enqueueSSE(controller, 'response.output_item.done', {
            type: 'response.output_item.done',
            item: {
              id: currentItemId,
              type: 'message',
              status: 'completed',
              role: 'assistant',
              content: textBuffer
                ? [{ type: 'output_text', text: textBuffer, annotations: [] }]
                : [],
            },
          });
        } else if (currentItemType === 'reasoning') {
          enqueueSSE(controller, 'response.output_item.done', {
            type: 'response.output_item.done',
            item: {
              id: currentItemId,
              type: 'reasoning',
              status: 'completed',
              summary: thinkingBuffer
                ? [{ type: 'text', text: thinkingBuffer }]
                : [],
            },
          });
        } else if (currentItemType === 'function_call') {
          enqueueSSE(controller, 'response.function_call_arguments.done', {
            type: 'response.function_call_arguments.done',
            item_id: currentItemId,
            output_index: 0,
            arguments: toolCallArgs,
          });

          enqueueSSE(controller, 'response.output_item.done', {
            type: 'response.output_item.done',
            item: {
              id: currentItemId,
              type: 'function_call',
              name: toolCallName,
              call_id: toolCallId,
              arguments: toolCallArgs,
              status: 'completed',
            },
          });
        }

        hasCurrentItem = false;
        hasStartedTextPart = false;
        textBuffer = '';
        thinkingBuffer = '';
        toolCallName = '';
        toolCallId = '';
        toolCallArgs = '';
      }

      // ── Event handlers for Anthropic SSE events ──────────────────────

      function onMessageStart(data: any) {
        ensureCreated();
      }

      function onContentBlockStart(data: any) {
        const block = data.content_block;
        if (!block) return;

        if (block.type === 'text') {
          startTextItem();
        } else if (block.type === 'thinking') {
          startReasoningItem();
        } else if (block.type === 'tool_use') {
          startToolUseItem(block.name, block.id);
        }
      }

      function onContentBlockDelta(data: any) {
        const delta = data.delta;
        if (!delta) return;

        if (delta.type === 'text_delta') {
          startTextItem();
          textBuffer += delta.text;
          enqueueSSE(controller, 'response.output_text.delta', {
            type: 'response.output_text.delta',
            delta: delta.text,
            index: 0,
          });
        } else if (delta.type === 'thinking_delta') {
          if (!hasStartedThinkingItem) {
            startReasoningItem();
          }
          thinkingBuffer += delta.thinking;
          enqueueSSE(controller, 'response.reasoning_summary.delta', {
            type: 'response.reasoning_summary.delta',
            delta: delta.thinking,
          });
        } else if (delta.type === 'input_json_delta') {
          if (currentItemType === 'function_call') {
            toolCallArgs += delta.partial_json;
            enqueueSSE(controller, 'response.function_call_arguments.delta', {
              type: 'response.function_call_arguments.delta',
              delta: delta.partial_json,
              output_index: 0,
            });
          }
        }
      }

      function onContentBlockStop() {
        finishCurrentItem();
      }

      function onMessageDelta(data: any) {
        if (data.delta?.stop_reason) {
          stopReason = data.delta.stop_reason;
        }
        if (data.usage) {
          lastUsage = data.usage;
        }
      }

      function onMessageStop() {
        // Nothing extra — completion is emitted when stream ends
      }

      // ── Parse SSE events ─────────────────────────────────────────────

      const reader = anthStream.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent = '';

      function handleLine(line: string) {
        if (line.startsWith('event: ')) {
          currentEvent = line.slice(7).trim();
        } else if (line.startsWith('data: ')) {
          const dataStr = line.slice(6).trim();
          if (!dataStr) return;

          let data: any;
          try {
            data = JSON.parse(dataStr);
          } catch { return; }

          switch (currentEvent) {
            case 'message_start':
              onMessageStart(data);
              break;
            case 'content_block_start':
              onContentBlockStart(data);
              break;
            case 'content_block_delta':
              onContentBlockDelta(data);
              break;
            case 'content_block_stop':
              onContentBlockStop();
              break;
            case 'message_delta':
              onMessageDelta(data);
              break;
            case 'message_stop':
              onMessageStop();
              break;
          }
        }
      }

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            // Flush remaining buffer
            if (buffer.trim()) {
              const lines = buffer.split('\n');
              for (const line of lines) {
                handleLine(line.trim());
              }
            }
            break;
          }

          const chunk = decoder.decode(value, { stream: true });
          buffer += chunk;

          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            handleLine(line.trim());
          }
        }
      } finally {
        reader.releaseLock();
      }

      // Flush any remaining open item
      finishCurrentItem();

      // Build usage
      const usage: any = {};
      if (lastUsage) {
        if (lastUsage.input_tokens !== undefined) usage.input_tokens = lastUsage.input_tokens;
        if (lastUsage.output_tokens !== undefined) usage.output_tokens = lastUsage.output_tokens;
        if (lastUsage.cache_read_input_tokens !== undefined) usage.input_tokens_disk = lastUsage.cache_read_input_tokens;
      }

      let responseStatus = 'completed';
      if (stopReason === 'max_tokens') responseStatus = 'incomplete';

      enqueueSSE(controller, 'response.completed', {
        type: 'response.completed',
        response: {
          id: responseId,
          object: 'response',
          created_at,
          model,
          status: responseStatus,
          output: [],
          usage: Object.keys(usage).length > 0 ? usage : null,
        },
      });

      controller.close();
    },
  });
}
