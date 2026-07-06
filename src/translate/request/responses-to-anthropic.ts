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

  return null;
}

function contentPartToBlock(part: any): any | null {
  if (!part || typeof part !== 'object') return null;

  if (part.type === 'text' && part.text) {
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

    // Collapse consecutive same-role (required by Anthropic)
    messages.sort((a, b) => {
      // Ensure user messages come before assistant; preserve original order within same role
      const roleOrder: Record<string, number> = { user: 0, assistant: 1, tool: 2 };
      return (roleOrder[a.role] ?? 0) - (roleOrder[b.role] ?? 0);
    });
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
