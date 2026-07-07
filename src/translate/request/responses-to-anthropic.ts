/**
 * Converts OpenAI Responses API request to Anthropic Messages request.
 */

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mapInputItem(item: any): { role: string; content: any } | null {
  if (!item || typeof item !== 'object') return null;

  // Message-type item
  if (item.type === 'message' || item.role) {
    if (!item.role) return null;

    if (typeof item.content === 'string') {
      return { role: item.role, content: item.content };
    }
    if (Array.isArray(item.content)) {
      const blocks = item.content.map((part: any) => contentPartToBlock(part)).filter(Boolean);
      return blocks.length > 0 ? { role: item.role, content: blocks } : null;
    }
    return null;
  }

  // input_text → single text block in user message
  if (item.type === 'input_text' && item.text) {
    return { role: 'user', content: item.text };
  }

  // input_image → image block in user message
  if (item.type === 'input_image' && item.image_url) {
    return {
      role: 'user',
      content: [imageBlock(item.image_url, item.detail)],
    };
  }

  // function_call_output → tool_result block in user message
  if (item.type === 'function_call_output') {
    return {
      role: 'user',
      content: [{
        type: 'tool_result',
        tool_use_id: item.call_id || '',
        content: item.output !== undefined ? String(item.output) : '',
      }],
    };
  }

  return null;
}

function contentPartToBlock(part: any): any | null {
  if (!part || typeof part !== 'object') return null;

  if ((part.type === 'text' || part.type === 'input_text' || part.type === 'output_text') && part.text) {
    return { type: 'text', text: part.text };
  }

  if (part.type === 'image_url' || part.image_url) {
    return imageBlock(part.image_url?.url || part.image_url, part.detail);
  }

  return null;
}

function imageBlock(url: string, detail?: string): any {
  // Base64 data URL
  const match = url.match(/^data:([^;]+);base64,(.*)$/);
  if (match) {
    return {
      type: 'image',
      source: { type: 'base64', media_type: match[1], data: match[2] },
    };
  }
  // External URL — Anthropic supports URL sources
  return {
    type: 'image',
    source: { type: 'url', url },
  };
}

function formatToolsForAnthropic(tools: any[] | undefined): any[] | undefined {
  if (!Array.isArray(tools) || tools.length === 0) return undefined;

  const anthTools = tools
    .map((t: any) => {
      if (!t || typeof t !== 'object') return null;
      if (t.type === 'function' && (t.name || t.function?.name)) {
        return {
          name: t.name || t.function?.name,
          description: t.description || t.function?.description || '',
          input_schema: t.parameters || t.function?.parameters || { type: 'object', properties: {} },
        };
      }
      // Web search, file search, code interpreter — not supported in Anthropic
      return null;
    })
    .filter(Boolean);

  return anthTools.length > 0 ? anthTools : undefined;
}

/**
 * Collapse consecutive messages with the same role into one by merging content.
 * Anthropic does not allow consecutive same-role messages.
 */
function collapseSameRole(messages: any[]): void {
  if (messages.length <= 1) return;

  let i = 1;
  while (i < messages.length) {
    const prev = messages[i - 1];
    const curr = messages[i];

    if (prev.role === curr.role) {
      // Merge content — handle both string and array forms
      if (typeof prev.content === 'string' && typeof curr.content === 'string') {
        prev.content = prev.content + '\n' + curr.content;
      } else {
        const prevArr = Array.isArray(prev.content) ? prev.content : [{ type: 'text', text: String(prev.content || '') }];
        const currArr = Array.isArray(curr.content) ? curr.content : [{ type: 'text', text: String(curr.content || '') }];
        prev.content = [...prevArr, ...currArr];
      }
      messages.splice(i, 1);
    } else {
      i++;
    }
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export function formatResponsesToAnthropic(body: any): any {
  const {
    model,
    input,
    max_output_tokens,
    temperature,
    top_p,
    stream,
    stop,
    tools,
    tool_choice,
    metadata,
    seed,
    user,
  } = body;

  // -- Build Anthropic messages from input ---------------------------------
  let systemText: string | undefined;
  const messages: any[] = [];

  if (typeof input === 'string') {
    messages.push({ role: 'user', content: input });
  } else if (Array.isArray(input)) {
    for (const item of input) {
      // Extract system/developer messages for Anthropic `system` field
      if (item.role === 'system' || item.role === 'developer') {
        const text = typeof item.content === 'string'
          ? item.content
          : Array.isArray(item.content)
            ? item.content.filter((p: any) => p.type === 'text').map((p: any) => p.text).join('\n')
            : '';
        if (text) {
          systemText = systemText ? systemText + '\n' + text : text;
        }
        continue;
      }

      const msg = mapInputItem(item);
      if (msg) messages.push(msg);
    }

    // Collapse consecutive same-role entries (required by Anthropic)
    collapseSameRole(messages);
  }

  if (messages.length === 0) {
    messages.push({ role: 'user', content: '' });
  }

  // -- Ensure the last message is from "user" (Anthropic requirement) -------
  // If the last message is from assistant, prepend an empty user message
  if (messages[messages.length - 1].role === 'assistant') {
    messages.push({ role: 'user', content: '.' });
  }

  // -- Build Anthropic request --------------------------------------------
  const anthRequest: any = {
    model,
    messages,
    max_tokens: max_output_tokens || 4096,
  };

  if (stream !== undefined) anthRequest.stream = stream;
  if (systemText) anthRequest.system = systemText;
  if (temperature !== undefined) anthRequest.temperature = temperature;
  if (top_p !== undefined) anthRequest.top_p = top_p;
  if (stop !== undefined) anthRequest.stop_sequences = Array.isArray(stop) ? stop : [stop];
  if (metadata !== undefined) anthRequest.metadata = metadata;

  const formattedTools = formatToolsForAnthropic(tools);
  if (formattedTools) anthRequest.tools = formattedTools;

  // tool_choice mapping: Responses "auto" / "required" / "none" / {"type":"function","name":"..."}
  if (tool_choice !== undefined) {
    if (tool_choice === 'auto') anthRequest.tool_choice = { type: 'auto' };
    else if (tool_choice === 'required') anthRequest.tool_choice = { type: 'any' };
    else if (tool_choice === 'none') anthRequest.tool_choice = { type: 'none' };
    else if (typeof tool_choice === 'object' && tool_choice.type === 'function' && tool_choice.name) {
      anthRequest.tool_choice = { type: 'tool', name: tool_choice.name };
    }
  }

  return anthRequest;
}
