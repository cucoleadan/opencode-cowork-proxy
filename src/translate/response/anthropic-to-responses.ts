/**
 * Converts Anthropic Messages API response to OpenAI Responses API format.
 */

let _counter = 0;
function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${String(++_counter).padStart(3, '0')}`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export function formatAnthropicToResponses(message: any, originalModel: string): any {
  const content = Array.isArray(message.content) ? message.content : [];
  const stopReason = message.stop_reason || 'end_turn';

  const output: any[] = [];
  const contentBlocks: any[] = [];

  for (const block of content) {
    if (block.type === 'text') {
      contentBlocks.push({
        type: 'output_text',
        text: block.text,
        annotations: [],
      });
    } else if (block.type === 'thinking') {
      // Anthropic thinking → Responses reasoning item
      if (contentBlocks.length > 0) {
        output.push({
          id: uid('msg'),
          type: 'message',
          status: 'completed',
          role: 'assistant',
          content: contentBlocks.splice(0),
        });
      }

      output.push({
        id: uid('rs'),
        type: 'reasoning',
        summary: block.thinking ? [{ type: 'text', text: block.thinking }] : [],
      });
    } else if (block.type === 'tool_use') {
      // Emit queued text content as a message item first
      if (contentBlocks.length > 0) {
        output.push({
          id: uid('msg'),
          type: 'message',
          status: 'completed',
          role: 'assistant',
          content: contentBlocks.splice(0),
        });
      }

      output.push({
        id: uid('fc'),
        type: 'function_call',
        name: block.name,
        call_id: block.id || uid('call'),
        arguments: JSON.stringify(block.input || {}),
        status: 'completed',
      });
    }
  }

  // -- Emit remaining text content ----------------------------------------
  if (contentBlocks.length > 0) {
    output.push({
      id: uid('msg'),
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: contentBlocks,
    });
  }

  // -- Empty output fallback ----------------------------------------------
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
  if (message.usage) {
    if (message.usage.input_tokens !== undefined) usage.input_tokens = message.usage.input_tokens;
    if (message.usage.output_tokens !== undefined) usage.output_tokens = message.usage.output_tokens;
    if (message.usage.cache_read_input_tokens !== undefined) {
      usage.input_tokens_disk = message.usage.cache_read_input_tokens;
    }
  }

  // -- Map stop_reason to status ------------------------------------------
  let responseStatus = 'completed';
  if (stopReason === 'max_tokens') responseStatus = 'incomplete';

  return {
    id: uid('resp'),
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    model: originalModel || message.model,
    output,
    usage,
    status: responseStatus,
  };
}
