/**
 * Converts OpenAI Responses API request to Chat Completions request.
 *
 * Responses API input can be a simple string or an array of items.
 * Chat Completions uses a `messages` array.
 */

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function inputItemToMessage(item: any): { role: string; content: any; tool_call_id?: string; tool_calls?: any[] } | null {
  if (!item || typeof item !== 'object') return null;

  // Message-type item (e.g. { role: "user", content: "...", type: "message" })
  if (item.type === 'message' || item.role) {
    const role = mapRole(item.role || 'user');
    if (!role) return null;

    if (typeof item.content === 'string') {
      return { role, content: item.content };
    }
    if (Array.isArray(item.content)) {
      const parts = item.content.map((part: any) => {
        if ((part.type === 'text' || part.type === 'input_text') && part.text) {
          return { type: 'text', text: part.text };
        }
        if (part.type === 'image_url' || part.image_url) {
          return { type: 'image_url', image_url: { url: part.image_url?.url || part.image_url } };
        }
        return null;
      }).filter(Boolean);
      if (parts.length > 0) return { role, content: parts };
      // Empty content array — try string content
      if (typeof item.content === 'string') return { role, content: item.content };
      // Keep non-user messages for turn ordering
      if (role === 'user') return null;
      return { role, content: '' };
    }
    // Null/undefined content — keep assistant messages for turn ordering
    if (role === 'user' && !item.content) return null;
    return { role, content: item.content || '' };
  }

  // input_text item
  if (item.type === 'input_text' && item.text) {
    return { role: 'user', content: item.text };
  }

  // input_image item
  if (item.type === 'input_image' && item.image_url) {
    return {
      role: 'user',
      content: [{ type: 'image_url', image_url: { url: item.image_url, detail: item.detail || 'auto' } }],
    };
  }

  // function_call → assistant tool_call message
  if (item.type === 'function_call') {
    return {
      role: 'assistant',
      content: null,
      tool_calls: [{
        id: item.call_id || item.id || '',
        type: 'function',
        function: {
          name: item.name || '',
          arguments: item.arguments || '{}',
        },
      }],
    };
  }

  // function_call_output → tool result
  if (item.type === 'function_call_output') {
    return {
      role: 'tool',
      tool_call_id: item.call_id || '',
      content: item.output !== undefined ? String(item.output) : '',
    };
  }

  // item_reference — cannot translate contextually, skip
  // file — could map to file-based content, but Chat Completions doesn't support it natively
  return null;
}

function mapRole(role: string): string | null {
  switch (role) {
    case 'user':
    case 'assistant':
      return role;
    case 'system':
    case 'developer':
      return 'system'; // Chat Completions uses "system" for both
    default:
      return null;
  }
}

function formatToolsForChat(tools: any[] | undefined): any[] | undefined {
  if (!Array.isArray(tools) || tools.length === 0) return undefined;

  const chatTools = tools
    .map((t: any) => {
      if (!t || typeof t !== 'object') return null;

      // Function-type tool
      if (t.type === 'function' && (t.name || t.function?.name)) {
        return {
          type: 'function',
          function: {
            name: t.name || t.function?.name,
            description: t.description || t.function?.description || '',
            parameters: t.parameters || t.function?.parameters || { type: 'object', properties: {} },
          },
        };
      }

      // Web search, file search, code interpreter — not supported in Chat Completions tool format, skip
      return null;
    })
    .filter(Boolean);

  return chatTools.length > 0 ? chatTools : undefined;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * Module-level cache of tool calls (call_id → {name, arguments}) from previous
 * response tiers. Used to reconstruct assistant tool_call messages when
 * processing function_call_output items in multi-turn conversations.
 */
const toolCallCache = new Map<string, { name: string; arguments: string }>();

export { toolCallCache };

export function formatResponsesToChat(body: any): any {
  const {
    model,
    input,
    instructions,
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

  // -- Build messages from input ------------------------------------------
  let messages: any[] = [];

  if (typeof input === 'string') {
    // Simple string input → single user message
    messages = [{ role: 'user', content: input }];
  } else if (Array.isArray(input)) {
    // Array of input items
    const systemTexts: string[] = [];

    for (const item of input) {
      if (item.role === 'system' || item.role === 'developer') {
        // Collect system messages separately
        if (typeof item.content === 'string') {
          systemTexts.push(item.content);
        } else if (Array.isArray(item.content)) {
          for (const part of item.content) {
            if (part.type === 'text') systemTexts.push(part.text);
          }
        }
        continue;
      }

      const msg = inputItemToMessage(item);
      if (msg) messages.push(msg);
    }

    // Prepend system message if collected
    if (systemTexts.length > 0) {
      messages = [{ role: 'system', content: systemTexts.join('\n') }, ...messages];
    }

    // Collapse consecutive same-role messages (common in Responses API input)
    messages = collapseSameRole(messages);

    // If still empty after processing, fall back to empty user message
    if (messages.length === 0) {
      messages = [{ role: 'user', content: '' }];
    }
  } else {
    // No input → empty user message
    messages = [{ role: 'user', content: '' }];
  }

  // -- Reconstruct assistant tool_call messages for tool results ----------
  // Chat Completions requires tool messages to be preceded by an assistant
  // message with matching tool_calls. Since the Responses API uses
  // previous_response_id for continuation, those assistant messages are
  // missing in our stateless translation. We reconstruct them from the cache.
  messages = injectToolCallMessages(messages);

  // -- Prepend `instructions` as system message if present ----------------
  if (instructions && typeof instructions === 'string') {
    messages = [{ role: 'system', content: instructions }, ...messages];
  }

  // -- Build Chat Completions request -------------------------------------
  const chatRequest: any = {
    model,
    messages,
  };

  if (max_output_tokens !== undefined) chatRequest.max_tokens = max_output_tokens;
  if (temperature !== undefined) chatRequest.temperature = temperature;
  if (top_p !== undefined) chatRequest.top_p = top_p;
  if (stream !== undefined) chatRequest.stream = stream;
  if (stop !== undefined) chatRequest.stop = Array.isArray(stop) ? stop : [stop];
  if (tool_choice !== undefined) {
    // Responses API: {"type":"function","name":"..."}  →  Chat Completions: {"type":"function","function":{"name":"..."}}
    if (typeof tool_choice === 'object' && tool_choice.type === 'function' && tool_choice.name) {
      chatRequest.tool_choice = { type: 'function', function: { name: tool_choice.name } };
    } else {
      chatRequest.tool_choice = tool_choice;
    }
  }
  if (metadata !== undefined) chatRequest.metadata = metadata;
  if (seed !== undefined) chatRequest.seed = seed;
  if (user !== undefined) chatRequest.user = user;

  const formattedTools = formatToolsForChat(tools);
  if (formattedTools) chatRequest.tools = formattedTools;

  return chatRequest;
}

// ---------------------------------------------------------------------------
// Internal
// ---------------------------------------------------------------------------

/**
 * Ensure each tool message is preceded by an assistant message with a matching
 * tool_call. Uses the cached tool calls from previous response tiers.
 * Without this, multi-turn tool conversations fail because Chat Completions
 * requires assistant tool_call messages before tool result messages.
 */
function injectToolCallMessages(messages: any[]): any[] {
  const result: any[] = [];
  // Track the last assistant message index (skip past tool messages)
  let lastAssistantIdx = -1;
  for (const msg of messages) {
    if (msg.role === 'tool' && msg.tool_call_id) {
      // Look back to find the last assistant message (skip tool messages)
      let hasMatchingCall = false;
      for (let i = result.length - 1; i >= 0; i--) {
        if (result[i].role === 'assistant') {
          hasMatchingCall = Array.isArray(result[i].tool_calls)
            && result[i].tool_calls.some((tc: any) => tc.id === msg.tool_call_id);
          break;
        }
      }
      if (!hasMatchingCall) {
        // Insert synthetic assistant message with the tool call from cache
        const stored = toolCallCache.get(msg.tool_call_id);
        result.push({
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: msg.tool_call_id,
            type: 'function',
            function: {
              name: stored?.name || 'unknown',
              arguments: stored?.arguments || '{}',
            },
          }],
        });
      }
    }
    result.push(msg);
  }
  return result;
}

/**
 * Collapse consecutive messages with the same role into a single message.
 * OpenAI APIs are generally tolerant of this, but Anthropic is not. Since
 * this translation is going to Chat Completions, it's a safety measure.
 */
function collapseSameRole(messages: any[]): any[] {
  if (messages.length <= 1) return messages;

  const result: any[] = [messages[0]];

  for (let i = 1; i < messages.length; i++) {
    const prev = result[result.length - 1];
    const curr = messages[i];

    if (prev.role === curr.role) {
      // Never merge tool messages — each has a unique tool_call_id
      if (prev.role === 'tool' || curr.role === 'tool') {
        result.push(curr);
        continue;
      }
      // For assistant messages, merge tool_calls separately from content
      if (prev.role === 'assistant' && curr.tool_calls) {
        prev.tool_calls = [...(prev.tool_calls || []), ...curr.tool_calls];
        // Keep first message's content if it has text, otherwise take from mergee
        if (!prev.content && curr.content) {
          prev.content = curr.content;
        }
        continue;
      }
      // Regular content merge for other roles (user, system)
      const prevContent = typeof prev.content === 'string' ? prev.content : JSON.stringify(prev.content);
      const currContent = typeof curr.content === 'string' ? curr.content : JSON.stringify(curr.content);
      prev.content = prevContent + '\n' + currContent;
    } else {
      result.push(curr);
    }
  }

  return result;
}
