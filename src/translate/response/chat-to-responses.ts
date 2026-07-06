/**
 * Converts OpenAI Chat Completions response to OpenAI Responses API format.
 */

let _counter = 0;
function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${String(++_counter).padStart(3, '0')}`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export function formatChatToResponses(completion: any, originalModel: string): any {
  const choice = completion.choices?.[0];
  const message = choice?.message || {};
  const finishReason = choice?.finish_reason || 'stop';

  const output: any[] = [];

  // -- Text content -------------------------------------------------------
  const contentBlocks: any[] = [];

  if (message.content) {
    contentBlocks.push({
      type: 'output_text',
      text: message.content,
      annotations: [],
    });
  }

  // -- Tool calls ---------------------------------------------------------
  if (Array.isArray(message.tool_calls)) {
    for (const tc of message.tool_calls) {
      if (contentBlocks.length > 0) {
        // Emit message item for text content first
        output.push({
          id: uid('msg'),
          type: 'message',
          status: 'completed',
          role: 'assistant',
          content: contentBlocks.splice(0),
        });
      }

      output.push({
        id: tc.id || uid('fc'),
        type: 'function_call',
        name: tc.function?.name || '',
        call_id: tc.id || uid('call'),
        arguments: tc.function?.arguments || '',
        status: 'completed',
      });
    }
  }

  // -- Emit remaining content blocks --------------------------------------
  if (contentBlocks.length > 0) {
    output.push({
      id: uid('msg'),
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: contentBlocks,
    });
  }

  // -- If output is still empty (empty response) --------------------------
  if (output.length === 0) {
    output.push({
      id: uid('msg'),
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [],
    });
  }

  // -- Build usage --------------------------------------------------------
  const usage: any = {};
  if (completion.usage) {
    if (completion.usage.prompt_tokens !== undefined) usage.input_tokens = completion.usage.prompt_tokens;
    if (completion.usage.completion_tokens !== undefined) usage.output_tokens = completion.usage.completion_tokens;
    if (completion.usage.total_tokens !== undefined) usage.total_tokens = completion.usage.total_tokens;

    // Map cached tokens if present
    if (completion.usage.prompt_tokens_details?.cached_tokens !== undefined) {
      usage.input_tokens_disk = completion.usage.prompt_tokens_details.cached_tokens;
    }
  }

  // -- Map finish_reason to status ----------------------------------------
  let responseStatus = 'completed';
  if (finishReason === 'length' || finishReason === 'max_tokens') {
    responseStatus = 'incomplete';
  }

  return {
    id: uid('resp'),
    object: 'response',
    created_at: completion.created || Math.floor(Date.now() / 1000),
    model: originalModel || completion.model,
    output,
    usage,
    status: responseStatus,
  };
}
