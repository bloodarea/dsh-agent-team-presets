/**
 * Capture what one advisor may see of a Session.
 *
 * An advisor is a second opinion: it receives the user's own words, the images
 * the user attached, the main Agent's text and tool calls, and the results those
 * calls returned. Everything else stays home — reasoning blocks, injected
 * reminders, review injections, and the Watchdog's notices are not the
 * conversation the user asked about, and forwarding an injection would let a
 * producer's text reach a second model as if it were context.
 *
 * Images travel as their own references, never as characters. A screenshot or a
 * design the user attached is often the whole question, so it is handed to the
 * request as an `image` block when the configured route accepts images; the
 * runtime drops them otherwise and says so, rather than silently consulting a
 * model that cannot see them. The character budget therefore bounds the text
 * only, and every kept image is announced in the text so the advisor knows it
 * is there.
 *
 * The capture is bounded by characters, not tokens: the budget is the member's
 * own `maxContextChars` (or the global default), so the same Session can feed a
 * small advisor and a large one. When the transcript does not fit, the first
 * user message and the newest tail are kept, and one marker accounts for every
 * message the budget left out.
 *
 * @module dsh-agent-team-presets/advisor/capture
 */
/**
 * User-role sources that are not the user's own words.
 *
 * A review injection and a Watchdog notice are written as user-role messages so
 * the main model reads them at its next step; a second model must not treat
 * either as the task, and re-capturing a review would let consultations feed on
 * each other.
 */
const FOREIGN_USER_SOURCES = [
    'advisor-review',
    'team-watchdog',
    'subagent-settled',
];
/** Opening tag a proactive review writes; user text carrying it is an injection too. */
const REVIEW_OPENING = '<advisor-review>';
/** Cap on one tool call's raw arguments, so one call cannot spend the whole budget. */
export const MAX_TOOL_ARGUMENT_CHARS = 1_200;
/** Cap on one tool result, for the same reason. */
export const MAX_TOOL_RESULT_CHARS = 4_000;
/**
 * Wrapper tags the transcript writes.
 *
 * A literal closing tag inside quoted content is escaped, so a file or tool
 * result cannot end the wrapper it is quoted in. An opening tag is left alone:
 * it cannot close one.
 */
const WRAPPER_CLOSING_TAG = /<\/\s*(transcript|user|assistant|tool_call|tool_result)\b[^>]*>/giu;
/**
 * Read one Session's derived history and capture it for an advisor.
 * @param messages - the Session's derived model-visible history, oldest first.
 * @param options - the character budget for the captured transcript.
 * @returns the bounded transcript and how many messages it left out.
 */
export function captureTranscript(messages, options) {
    const entries = captureMessages(messages);
    return {
        ...serializeCaptured(entries, options.maxChars),
        images: captureImages(messages),
    };
}
/**
 * Every image the user attached that a request may still carry.
 *
 * Only user messages are read: an image the assistant produced is its own
 * output, not the material the user asked about. An offloaded image keeps its
 * place in the text but not its bytes, so it is not returned here.
 * @param messages - the Session's derived model-visible history, oldest first.
 * @returns the image references, in Session order.
 */
export function captureImages(messages) {
    const images = [];
    for (const message of messages) {
        if (message.role !== 'user')
            continue;
        if (message.source.kind !== 'user')
            continue;
        for (const block of message.content) {
            if (block.type !== 'image')
                continue;
            if (block.offloaded === true)
                continue;
            images.push(block.attachment);
        }
    }
    return images;
}
/**
 * Capture the messages an advisor may see, skipping everything else.
 * @param messages - the Session's derived model-visible history, oldest first.
 * @returns one rendered entry per captured message, in Session order.
 */
export function captureMessages(messages) {
    const captured = [];
    for (const message of messages) {
        const entry = message.role === 'user'
            ? userEntry(message)
            : message.role === 'assistant'
                ? assistantEntry(message)
                : message.role === 'tool'
                    ? toolEntry(message)
                    : undefined;
        if (entry !== undefined)
            captured.push(entry);
    }
    return captured;
}
/**
 * Bound captured entries to a character budget.
 *
 * Everything fits until the budget is exceeded. After that the first user
 * message is the head and the newest messages fill the tail; the newest message
 * alone is cut rather than dropped, because the latest evidence is the most
 * useful thing an advisor can read.
 * @param entries - captured entries in Session order.
 * @param maxChars - character budget; a non-positive value keeps everything.
 * @returns the bounded transcript and the omitted-message count.
 */
export function serializeCaptured(entries, maxChars) {
    if (entries.length === 0)
        return { text: '', omittedMessages: 0 };
    const rendered = entries.map(entry => entry.text);
    if (maxChars <= 0)
        return { text: rendered.join('\n\n'), omittedMessages: 0 };
    if (rendered.reduce((sum, text) => sum + text.length + 2, 0) <= maxChars) {
        return { text: rendered.join('\n\n'), omittedMessages: 0 };
    }
    const headIndex = entries.findIndex(entry => entry.role === 'user');
    const head = headIndex === -1 ? undefined : cut(rendered[headIndex], Math.floor(maxChars / 2));
    let remaining = maxChars - (head === undefined ? 0 : head.length + 2);
    const tail = [];
    let used = 0;
    for (let index = entries.length - 1; index > headIndex; index -= 1) {
        const text = rendered[index];
        const cost = text.length + 2;
        if (used + cost > remaining) {
            if (tail.length === 0 && remaining > 2)
                tail.unshift(cut(text, remaining - 2));
            break;
        }
        used += cost;
        tail.unshift(text);
    }
    const tailStart = entries.length - tail.length;
    const omitted = headIndex === -1 ? tailStart : tailStart - headIndex - 1;
    const parts = [head, omitted > 0 ? omittedMarker(omitted) : undefined, ...tail];
    return {
        text: parts.filter((part) => part !== undefined).join('\n\n'),
        omittedMessages: omitted,
    };
}
/**
 * The marker one bounded transcript writes where messages were left out.
 * @param count - how many captured messages the budget dropped.
 * @returns the model-facing marker line.
 */
export function omittedMarker(count) {
    return `[${count} earlier messages omitted]`;
}
/** The text blocks of one message, joined; reasoning and binary blocks are not text. */
function textOf(blocks) {
    return blocks
        .flatMap(block => block.type === 'text' ? [block.text] : [])
        .join('\n')
        .trim();
}
/** Capture the user's own words; injected producer text is not the task. */
function userEntry(message) {
    const source = message.source.kind;
    if (FOREIGN_USER_SOURCES.includes(source))
        return undefined;
    // Every other producer's kind falls through: only the user kind is the user.
    if (source !== 'user')
        return undefined;
    const text = textOf(message.content);
    if (text === '' || text.startsWith(REVIEW_OPENING))
        return undefined;
    return { role: 'user', text: `<user>\n${escapeClosingTags(text)}\n</user>` };
}
/** Capture the main Agent's text and the calls it made; its reasoning stays home. */
function assistantEntry(message) {
    const parts = [];
    const text = textOf(message.content);
    if (text !== '')
        parts.push(escapeClosingTags(text));
    for (const block of message.content) {
        if (block.type !== 'tool-call')
            continue;
        const argumentsText = block.arguments.length > MAX_TOOL_ARGUMENT_CHARS
            ? `${block.arguments.slice(0, MAX_TOOL_ARGUMENT_CHARS)}…[arguments truncated]`
            : block.arguments;
        parts.push(`<tool_call name="${escapeAttribute(block.name)}">\n${escapeClosingTags(argumentsText)}\n</tool_call>`);
    }
    if (parts.length === 0)
        return undefined;
    return { role: 'assistant', text: `<assistant>\n${parts.join('\n')}\n</assistant>` };
}
/** Capture what one call returned; a failure is part of the evidence. */
function toolEntry(message) {
    const text = textOf(message.content);
    const body = text.length > MAX_TOOL_RESULT_CHARS
        ? `${text.slice(0, MAX_TOOL_RESULT_CHARS)}…[result truncated]`
        : text;
    const error = message.isError === true ? ' error="true"' : '';
    return { role: 'tool', text: `<tool_result${error}>\n${escapeClosingTags(body === '' ? '(no output)' : body)}\n</tool_result>` };
}
/** Escape every closing wrapper tag inside quoted content. */
function escapeClosingTags(text) {
    return text.replace(WRAPPER_CLOSING_TAG, match => match.replace('</', '&lt;/'));
}
/** Escape one attribute value: quotes would end the attribute, newlines would end the line. */
function escapeAttribute(value) {
    return value.replace(/"/gu, '&quot;').replace(/\s+/gu, ' ').trim();
}
/** Cut one entry to a budget, marking the cut so the advisor knows text is missing. */
function cut(text, limit) {
    if (text.length <= limit)
        return text;
    if (limit <= 1)
        return '…';
    return `${text.slice(0, limit - 1)}…`;
}
