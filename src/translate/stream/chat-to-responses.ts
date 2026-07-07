/**
 * Transforms OpenAI Chat Completions SSE stream into OpenAI Responses API SSE stream.
 *
 * Chat Completions SSE:
 *   data: {"choices":[{"delta":{"role":"assistant","content":"..."}}]}
 *   data: {"choices":[{"delta":{"tool_calls":[...]}}]}
 *   data: [DONE]
 *
 * Responses API SSE (spec from openai-openapi):
 *   event: response.created
 *   event: response.in_progress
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

export interface StoredToolCall {
  name: string;
  arguments: string;
  itemId: string;
}

export function streamChatToResponses(
  chatStream: ReadableStream,
  model: string,
  options?: {
    responseId?: string;
    onToolCall?: (callId: string, name: string, args: string, itemId: string) => void;
  },
): ReadableStream {
  const responseId = options?.responseId || uid('resp');
  const created_at = Math.floor(Date.now() / 1000);
  let seq = 0;
  function nextSeq(): number {
    return ++seq;
  }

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
      let sentInProgress = false;
      let currentItem: {
        type: 'message';
        id: string;
        text: string;
        role: string;
        outputIndex: number;
      } | {
        type: 'tool_call';
        id: string;
        callId: string;
        name: string;
        args: string;
        outputIndex: number;
      } | null = null;

      let nextOutputIndex = 0;
      let finishReason: string | null = null;
      let lastUsage: any = null;

      // Text delta buffer to avoid token-level SSE events
      let textDeltaBuffer = '';
      const MIN_FLUSH_SIZE = 20;
      const BOUNDARY_RE = /[.!?\n]| {2,}/;

      function flushTextDelta() {
        if (!textDeltaBuffer) return;
        if (currentItem && currentItem.type === 'message') {
          currentItem.text += textDeltaBuffer;
          enqueueSSE(controller, 'response.output_text.delta', {
            type: 'response.output_text.delta',
            item_id: currentItem.id,
            output_index: currentItem.outputIndex,
            content_index: 0,
            delta: textDeltaBuffer,
            sequence_number: nextSeq(),
            logprobs: null,
          });
        }
        textDeltaBuffer = '';
      }

      // ── SSE helpers ────────────────────────────────────────────────────

      function emitCreated() {
        if (!sentCreated) {
          sentCreated = true;
          enqueueSSE(controller, 'response.created', {
            type: 'response.created',
            response: {
              id: responseId,
              object: 'response',
              created_at,
              status: 'in_progress',
              completed_at: null,
              error: null,
              incomplete_details: null,
              instructions: null,
              max_output_tokens: null,
              model,
              output: [],
              parallel_tool_calls: true,
              previous_response_id: null,
              reasoning: { effort: null, summary: null },
              store: true,
              temperature: 1,
              text: { format: { type: 'text' } },
              tool_choice: 'auto',
              tools: [],
              top_p: 1,
              truncation: 'disabled',
              usage: null,
              user: null,
              metadata: {},
            },
            sequence_number: nextSeq(),
          });
        }
      }

      function emitInProgress() {
        if (!sentInProgress) {
          sentInProgress = true;
          enqueueSSE(controller, 'response.in_progress', {
            type: 'response.in_progress',
            response: {
              id: responseId,
              object: 'response',
              created_at,
              status: 'in_progress',
              error: null,
              incomplete_details: null,
              instructions: null,
              model,
              output: [],
              parallel_tool_calls: true,
              previous_response_id: null,
              store: true,
              temperature: 1,
              tool_choice: 'auto',
              tools: [],
              top_p: 1,
              truncation: 'disabled',
              usage: null,
              metadata: {},
            },
            sequence_number: nextSeq(),
          });
        }
      }

      function startMessageItem() {
        emitCreated();
        emitInProgress();
        // Only finish if switching from a different item type (e.g. tool_call)
        if (currentItem && currentItem.type !== 'message') {
          finishCurrentItem();
        }

        if (currentItem?.type !== 'message') {
          const id = uid('msg');
          const idx = nextOutputIndex++;
          currentItem = { type: 'message', id, text: '', role: 'assistant', outputIndex: idx };

          enqueueSSE(controller, 'response.output_item.added', {
            type: 'response.output_item.added',
            output_index: idx,
            item: {
              id,
              type: 'message',
              status: 'in_progress',
              role: 'assistant',
              content: [],
            },
            sequence_number: nextSeq(),
          });

          enqueueSSE(controller, 'response.content_part.added', {
            type: 'response.content_part.added',
            item_id: id,
            output_index: idx,
            content_index: 0,
            part: { type: 'output_text', text: '', annotations: [] },
            sequence_number: nextSeq(),
          });
        }
      }

      function startToolCallItem(callId: string, name: string) {
        flushTextDelta();
        emitCreated();
        emitInProgress();
        finishCurrentItem();

        if (currentItem?.type !== 'tool_call' || currentItem.callId !== callId) {
          const id = callId || uid('fc');
          const idx = nextOutputIndex++;
          currentItem = { type: 'tool_call', id, callId, name, args: '', outputIndex: idx };

          enqueueSSE(controller, 'response.output_item.added', {
            type: 'response.output_item.added',
            output_index: idx,
            item: {
              id,
              type: 'function_call',
              status: 'in_progress',
              call_id: callId,
              name,
              arguments: '',
            },
            sequence_number: nextSeq(),
          });
        }
      }

      /** Finishes current item. Returns the finalized item object for inclusion in completed event. */
      function finishCurrentItem(): any | null {
        flushTextDelta();
        if (!currentItem) return null;

        let finalizedItem: any = null;

        if (currentItem.type === 'message') {
          const { id, text, role, outputIndex } = currentItem;
          const content = text
            ? [{ type: 'output_text' as const, text, annotations: [] as string[] }]
            : [];

          if (text) {
            enqueueSSE(controller, 'response.output_text.done', {
              type: 'response.output_text.done',
              item_id: id,
              output_index: outputIndex,
              content_index: 0,
              text,
              sequence_number: nextSeq(),
              logprobs: null,
            });
          }

          enqueueSSE(controller, 'response.content_part.done', {
            type: 'response.content_part.done',
            item_id: id,
            output_index: outputIndex,
            content_index: 0,
            part: {
              type: 'output_text',
              text,
              annotations: [],
            },
            sequence_number: nextSeq(),
          });

          finalizedItem = {
            id,
            type: 'message',
            status: 'completed',
            role,
            content,
          };

          enqueueSSE(controller, 'response.output_item.done', {
            type: 'response.output_item.done',
            output_index: outputIndex,
            item: finalizedItem,
            sequence_number: nextSeq(),
          });
        } else {
          // tool_call
          const { id, callId, name, args, outputIndex } = currentItem;

          if (args) {
            enqueueSSE(controller, 'response.function_call_arguments.done', {
              type: 'response.function_call_arguments.done',
              item_id: id,
              name,
              output_index: outputIndex,
              arguments: args,
              sequence_number: nextSeq(),
            });
          }

          finalizedItem = {
            id,
            type: 'function_call',
            status: 'completed',
            call_id: callId,
            name,
            arguments: args,
          };

          enqueueSSE(controller, 'response.output_item.done', {
            type: 'response.output_item.done',
            output_index: outputIndex,
            item: finalizedItem,
            sequence_number: nextSeq(),
          });

          // Notify caller about completed tool call for caching
          if (options?.onToolCall) {
            options.onToolCall(callId, name, args, id);
          }
        }

        currentItem = null;
        return finalizedItem;
      }

      // ── Chat Completions chunk processing ─────────────────────────────

      const outputItems: any[] = [];

      function processChunk(parsed: any) {
        if (parsed.usage) lastUsage = parsed.usage;
        if (parsed.choices?.[0]?.finish_reason) {
          finishReason = parsed.choices[0].finish_reason;
        }

        const delta = parsed.choices?.[0]?.delta;
        if (!delta) return;

        // Role-only (assistant start marker)
        if (delta.role === 'assistant' && !delta.content && !delta.tool_calls) {
          emitCreated();
          emitInProgress();
          return;
        }

        // Tool calls
        if (delta.tool_calls?.length > 0) {
          const tc = delta.tool_calls[0];

          // First chunk carries {id, type, function: {name}}
          if (tc.id && tc.function?.name) {
            startToolCallItem(tc.id, tc.function.name);
          }

          // Subsequent chunks carry {index, function: {arguments}}
          if (tc.function?.arguments) {
            const args = tc.function.arguments;
            if (currentItem && currentItem.type === 'tool_call') {
              currentItem.args += args;
            }
            enqueueSSE(controller, 'response.function_call_arguments.delta', {
              type: 'response.function_call_arguments.delta',
              item_id: currentItem?.id || '',
              output_index: currentItem?.type === 'tool_call' ? currentItem.outputIndex : 0,
              delta: args,
              sequence_number: nextSeq(),
            });
          }
          return;
        }

        // Text content (buffered)
        if (delta.content) {
          startMessageItem();
          textDeltaBuffer += delta.content;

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

      // Finish the last open item and capture it
      const lastItem = finishCurrentItem();
      if (lastItem) outputItems.push(lastItem);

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
          status: responseStatus,
          completed_at: Math.floor(Date.now() / 1000),
          error: null,
          incomplete_details: null,
          instructions: null,
          max_output_tokens: null,
          model,
          output: outputItems,
          parallel_tool_calls: true,
          previous_response_id: null,
          reasoning: { effort: null, summary: null },
          store: true,
          temperature: 1,
          text: { format: { type: 'text' } },
          tool_choice: 'auto',
          tools: [],
          top_p: 1,
          truncation: 'disabled',
          usage: Object.keys(usage).length > 0 ? usage : null,
          user: null,
          metadata: {},
        },
        sequence_number: nextSeq(),
      });

      controller.close();
    },
  });
}
