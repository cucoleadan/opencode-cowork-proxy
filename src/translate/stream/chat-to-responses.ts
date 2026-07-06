/**
 * Transforms OpenAI Chat Completions SSE stream into OpenAI Responses API SSE stream.
 *
 * Chat Completions SSE (data: lines):
 *   {choices:[{delta:{content/role/tool_calls}}]}
 *   [DONE]
 *
 * Responses API SSE (event: / data: pairs):
 *   response.created
 *   response.output_item.added
 *   response.output_text.delta
 *   response.function_call_arguments.delta
 *   response.completed
 */

let _counter = 0;
function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${String(++_counter).padStart(3, '0')}`;
}

export function streamChatToResponses(
  chatStream: ReadableStream,
  model: string,
): ReadableStream {
  const responseId = uid('resp');
  const msgId = uid('msg');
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
      let hasSentItemAdded = false;
      let hasSentContentPart = false;
      let textBuffer = '';
      let finishReason: string | null = null;
      let lastUsage: any = null;

      // Tool call tracking
      let toolCallInProgress: any = null;      // current tool call being assembled
      let toolCallArgBuffer = '';

      const reader = chatStream.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      function flushTextDoneIfNeeded() {
        if (textBuffer) {
          enqueueSSE(controller, 'response.output_text.done', {
            type: 'response.output_text.done',
            text: textBuffer,
            index: 0,
          });
          textBuffer = '';
        }
      }

      function finishToolCallIfNeeded() {
        if (toolCallInProgress) {
          enqueueSSE(controller, 'response.function_call_arguments.done', {
            type: 'response.function_call_arguments.done',
            item_id: toolCallInProgress.call_id,
            output_index: 0,
            arguments: toolCallArgBuffer,
          });
          // Mark function_call item as completed
          enqueueSSE(controller, 'response.output_item.done', {
            type: 'response.output_item.done',
            item: {
              ...toolCallInProgress,
              arguments: toolCallArgBuffer,
              status: 'completed',
            },
          });
          toolCallInProgress = null;
          toolCallArgBuffer = '';
          hasSentItemAdded = false; // Reset so next text block triggers new item
        }
      }

      function ensureCreated() {
        if (!hasSentCreated) {
          hasSentCreated = true;

          // Emit response.created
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

      function ensureItemAdded() {
        ensureCreated();
        if (!hasSentItemAdded) {
          hasSentItemAdded = true;
          enqueueSSE(controller, 'response.output_item.added', {
            type: 'response.output_item.added',
            item: {
              id: msgId,
              type: 'message',
              status: 'in_progress',
              role: 'assistant',
              content: [],
            },
          });
        }
      }

      function ensureContentPart() {
        ensureItemAdded();
        if (!hasSentContentPart) {
          hasSentContentPart = true;
          enqueueSSE(controller, 'response.content_part.added', {
            type: 'response.content_part.added',
            part: {
              type: 'output_text',
              text: '',
              annotations: [],
            },
            index: 0,
          });
        }
      }

      function sendDelta(text: string) {
        ensureContentPart();
        textBuffer += text;
        enqueueSSE(controller, 'response.output_text.delta', {
          type: 'response.output_text.delta',
          delta: text,
          index: 0,
        });
      }

      function sendToolCallDelta(delta: any, parsed: any) {
        ensureCreated();

        const tc = delta.tool_calls?.[0];
        if (!tc) return;

        const callId = tc.id;

        if (callId && (!toolCallInProgress || toolCallInProgress.call_id !== callId)) {
          // New tool call — emit previous item done if any
          if (hasSentItemAdded) {
            flushTextDoneIfNeeded();
          }

          toolCallInProgress = {
            id: callId || uid('fc'),
            type: 'function_call',
            name: tc.function?.name || '',
            call_id: callId || uid('call'),
            arguments: '',
            status: 'in_progress',
          };
          toolCallArgBuffer = '';

          enqueueSSE(controller, 'response.output_item.added', {
            type: 'response.output_item.added',
            item: { ...toolCallInProgress },
          });

          // If there was a text item in progress, mark it
          if (hasSentItemAdded) {
            enqueueSSE(controller, 'response.output_item.done', {
              type: 'response.output_item.done',
              item: {
                id: msgId,
                type: 'message',
                status: 'completed',
                role: 'assistant',
                content: [{ type: 'output_text', text: textBuffer, annotations: [] }],
              },
            });
          }

          hasSentItemAdded = true; // keep from creating duplicate message item
        }

        if (tc.function?.arguments) {
          toolCallArgBuffer += tc.function.arguments;
          enqueueSSE(controller, 'response.function_call_arguments.delta', {
            type: 'response.function_call_arguments.delta',
            delta: tc.function.arguments,
            output_index: 0,
          });
        }
      }

      function processChunk(parsed: any) {
        // Capture usage
        if (parsed.usage) {
          lastUsage = parsed.usage;
        }

        // Capture finish reason
        if (parsed.choices?.[0]?.finish_reason) {
          finishReason = parsed.choices[0].finish_reason;
        }

        const delta = parsed.choices?.[0]?.delta;
        if (!delta) return;

        // Tool call delta
        if (delta.tool_calls?.length > 0) {
          sendToolCallDelta(delta, parsed);
          return;
        }

        // Content text delta
        if (delta.content) {
          sendDelta(delta.content);
          return;
        }

        // Role-only delta (start of assistant response)
        if (delta.role === 'assistant' && !delta.content) {
          ensureCreated();
          return;
        }
      }

      function emitCompletion() {
        // Close in-progress tool call
        finishToolCallIfNeeded();

        // Close text block
        if (hasSentContentPart) {
          flushTextDoneIfNeeded();
        }

        // Close message item
        if (hasSentItemAdded) {
          enqueueSSE(controller, 'response.content_part.done', {
            type: 'response.content_part.done',
            index: 0,
          });

          enqueueSSE(controller, 'response.output_item.done', {
            type: 'response.output_item.done',
            item: {
              id: msgId,
              type: 'message',
              status: 'completed',
              role: 'assistant',
              content: textBuffer
                ? [{ type: 'output_text', text: textBuffer, annotations: [] }]
                : [],
            },
          });
        }

        // Build usage
        const usage: any = {};
        if (lastUsage) {
          if (lastUsage.prompt_tokens !== undefined) usage.input_tokens = lastUsage.prompt_tokens;
          if (lastUsage.completion_tokens !== undefined) usage.output_tokens = lastUsage.completion_tokens;
          if (lastUsage.total_tokens !== undefined) usage.total_tokens = lastUsage.total_tokens;
        }

        let responseStatus = 'completed';
        if (finishReason === 'length' || finishReason === 'max_tokens') responseStatus = 'incomplete';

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
      }

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            // Flush remaining buffer
            if (buffer.trim()) {
              const lines = buffer.split('\n');
              for (const line of lines) {
                const trimmed = line.trim();
                if (trimmed.startsWith('data: ') && trimmed !== 'data: [DONE]') {
                  try {
                    processChunk(JSON.parse(trimmed.slice(6)));
                  } catch { /* skip parse errors */ }
                }
              }
            }
            break;
          }

          const chunk = decoder.decode(value, { stream: true });
          buffer += chunk;

          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            if (trimmed === 'data: [DONE]') continue;
            if (trimmed.startsWith('data: ')) {
              try {
                processChunk(JSON.parse(trimmed.slice(6)));
              } catch { continue; }
            }
          }
        }
      } finally {
        reader.releaseLock();
      }

      emitCompletion();
      controller.close();
    },
  });
}
