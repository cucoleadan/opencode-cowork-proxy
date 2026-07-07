/**
 * Transforms OpenAI Chat Completions SSE stream into OpenAI Responses API SSE stream.
 *
 * Chat Completions SSE:
 *   data: {"choices":[{"delta":{"role":"assistant","content":"..."}}]}
 *   data: {"choices":[{"delta":{"tool_calls":[...]}}]}
 *   data: [DONE]
 *
 * Responses API SSE:
 *   event: response.created
 *   event: response.output_item.added       (message or function_call)
 *   event: response.content_part.added       (for message items)
 *   event: response.output_text.delta       (text tokens)
 *   event: response.output_text.done
 *   event: response.content_part.done
 *   event: response.output_item.done
 *   event: response.output_item.added       (next item, e.g. function_call)
 *   event: response.function_call_arguments.delta
 *   event: response.function_call_arguments.done
 *   event: response.completed
 */

let _counter = 0;
function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${String(++_counter).padStart(3, '0')}`;
}

export function streamChatToResponses(
  chatStream: ReadableStream,
  model: string,
  onToolCall?: (callId: string, name: string, args: string) => void,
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
      // ── State ──────────────────────────────────────────────────────────
      let sentCreated = false;
      /** Which item type is currently in progress: 'message' | 'tool_call' | null */
      let currentItem: { type: 'message'; id: string; text: string }
                      | { type: 'tool_call'; id: string; callId: string; name: string; args: string }
                      | null = null;

      let finishReason: string | null = null;
      let lastUsage: any = null;

      /**
       * Text delta buffer — accumulates tiny token-level chunks and emits
       * them as larger `output_text.delta` events. This prevents codex
       * from rendering each token as a separate bullet point.
       */
      let textDeltaBuffer = '';
      const MIN_FLUSH_SIZE = 40; // characters — emit when buffer >= this
      const BOUNDARY_RE = /[.!?\n]| {2,}/; // flush at sentence/punctuation boundaries

      /** Flush accumulated text deltas into an SSE event and the item text. */
      function flushTextDelta() {
        if (!textDeltaBuffer) return;
        if (currentItem && currentItem.type === 'message') {
          currentItem.text += textDeltaBuffer;
        }
        console.log(`[buffer] flush ${textDeltaBuffer.length} chars: "${textDeltaBuffer.slice(0, 40)}"`);
        enqueueSSE(controller, 'response.output_text.delta', {
          type: 'response.output_text.delta',
          delta: textDeltaBuffer,
          index: 0,
        });
        textDeltaBuffer = '';
      }

      // ── SSE helpers ────────────────────────────────────────────────────

      function ensureCreated() {
        if (!sentCreated) {
          sentCreated = true;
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

      /** Start (or switch to) a message item. Only finishes prior item if switching type. */
      function startMessageItem() {
        ensureCreated();
        // Only finish the current item if it's NOT a message (e.g. switching from tool_call)
        if (currentItem && currentItem.type !== 'message') {
          finishCurrentItem();
        }

        if (currentItem?.type !== 'message') {
          const id = uid('msg');
          currentItem = { type: 'message', id, text: '' };

          enqueueSSE(controller, 'response.output_item.added', {
            type: 'response.output_item.added',
            item: { id, type: 'message', status: 'in_progress', role: 'assistant', content: [] },
          });

          enqueueSSE(controller, 'response.content_part.added', {
            type: 'response.content_part.added',
            part: { type: 'output_text', text: '', annotations: [] },
            index: 0,
          });
        }
      }

      /** Start (or switch to) a function_call item. Finishes any prior item first. */
      function startToolCallItem(callId: string, name: string) {
        ensureCreated();
        flushTextDelta(); // flush any buffered text before switching to tool
        finishCurrentItem();

        if (currentItem?.type !== 'tool_call' || (currentItem as any).callId !== callId) {
          currentItem = { type: 'tool_call', id: callId || uid('fc'), callId, name, args: '' };

          enqueueSSE(controller, 'response.output_item.added', {
            type: 'response.output_item.added',
            item: {
              id: currentItem.id,
              type: 'function_call',
              name,
              call_id: callId,
              arguments: '',
              status: 'in_progress',
            },
          });
        }
      }

      /** Gracefully finish whatever item is in progress. */
      function finishCurrentItem() {
        flushTextDelta(); // flush any remaining buffered text
        if (!currentItem) return;

        if (currentItem.type === 'message') {
          const { id, text } = currentItem;

          if (text) {
            enqueueSSE(controller, 'response.output_text.done', {
              type: 'response.output_text.done',
              text,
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
              id,
              type: 'message',
              status: 'completed',
              role: 'assistant',
              content: text ? [{ type: 'output_text', text, annotations: [] }] : [],
            },
          });
        } else {
          // tool_call
          const { id, callId, name, args } = currentItem;

          if (args) {
            enqueueSSE(controller, 'response.function_call_arguments.done', {
              type: 'response.function_call_arguments.done',
              item_id: id,
              output_index: 0,
              arguments: args,
            });
          }

          enqueueSSE(controller, 'response.output_item.done', {
            type: 'response.output_item.done',
            item: {
              id,
              type: 'function_call',
              name,
              call_id: callId,
              arguments: args,
              status: 'completed',
            },
          });

          // Notify caller about completed tool call for caching
          if (onToolCall) {
            onToolCall(callId, name, args);
          }
        }

        currentItem = null;
      }

      // ── Chat Completions chunk processing ─────────────────────────────

      function processChunk(parsed: any) {
        // Usage from final chunk
        if (parsed.usage) lastUsage = parsed.usage;
        if (parsed.choices?.[0]?.finish_reason) {
          finishReason = parsed.choices[0].finish_reason;
        }

        const delta = parsed.choices?.[0]?.delta;
        if (!delta) return;

        // ── Role-only (assistant start marker) ──
        if (delta.role === 'assistant' && !delta.content && !delta.tool_calls) {
          ensureCreated();
          return;
        }

        // ── Tool calls ──
        if (delta.tool_calls?.length > 0) {
          const tc = delta.tool_calls[0];

          // First tool call chunk carries {id, type, function: {name}}
          if (tc.id && tc.function?.name) {
            startToolCallItem(tc.id, tc.function.name);
          }

          // Subsequent chunks carry {index, function: {arguments}}
          if (tc.function?.arguments) {
            const args = tc.function.arguments;
            if (currentItem && currentItem.type === 'tool_call') {
              (currentItem as any).args += args;
            }
            enqueueSSE(controller, 'response.function_call_arguments.delta', {
              type: 'response.function_call_arguments.delta',
              delta: args,
              output_index: 0,
            });
          }
          return;
        }

        // ── Text content (buffered — accumulate tiny chunks into sensible events) ──
        if (delta.content) {
          startMessageItem();
          textDeltaBuffer += delta.content;

          // Flush when buffer is large enough or hits a boundary
          if (textDeltaBuffer.length >= MIN_FLUSH_SIZE || BOUNDARY_RE.test(textDeltaBuffer.slice(-8))) {
            flushTextDelta();
          }
          return;
        }
      }

      // ── Stream reading ────────────────────────────────────────────────

      const reader = chatStream.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            // Drain remaining buffer
            if (buffer.trim()) {
              for (const line of buffer.split('\n')) {
                const t = line.trim();
                if (t.startsWith('data: ') && t !== 'data: [DONE]') {
                  try { processChunk(JSON.parse(t.slice(6))); } catch { /* skip */ }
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
            const t = line.trim();
            if (!t || t === 'data: [DONE]') continue;
            if (t.startsWith('data: ')) {
              try { processChunk(JSON.parse(t.slice(6))); } catch { continue; }
            }
          }
        }
      } finally {
        reader.releaseLock();
      }

      // ── Completion ────────────────────────────────────────────────────

      finishCurrentItem();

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

      controller.close();
    },
  });
}
