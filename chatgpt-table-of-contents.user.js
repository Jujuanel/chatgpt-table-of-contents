// ==UserScript==
// @name         ChatGPT Table of Contents
// @name:zh-CN   ChatGPT 对话目录
// @namespace    https://github.com/Jujuanel/chatgpt-table-of-contents
// @version      2.2.0
// @description  Show a native-style table of contents on the right of ChatGPT conversations, covering every prompt and scheduled task update from the start of the conversation.
// @description:zh-CN 在 ChatGPT 网页版右侧显示对话目录，从第一条提问开始覆盖整个对话的提问与定时任务更新。参考网页版原生样式实现。
// @author       Jujuanel
// @license      MIT
// @match        https://chatgpt.com/*
// @icon         https://chatgpt.com/favicon.ico
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  "use strict";

  const ROOT_ID = "chatgpt-table-of-contents";
  const STYLE_ID = `${ROOT_ID}-style`;
  const LOG_PREFIX = "[ChatGPT Table of Contents]";
  const SCROLLER_SELECTOR = ".thread-scroll-container";
  const TURN_KEY_ATTRIBUTE = "data-turn-key";
  const TURN_SELECTOR = `[${TURN_KEY_ATTRIBUTE}]`;
  const MESSAGE_IDS_ATTRIBUTE = "data-chatgpt-search-message-ids";
  const BUBBLE_SELECTOR = "[data-user-message-bubble]";
  const USER_ROLE_SELECTOR = '[data-conversation-role="user"]';
  const HEADER_SELECTOR = "header[data-app-shell-titlebar]";
  const CONVERSATION_ATTRIBUTE = "data-chatgpt-selection-conversation-id";
  const LOCAL_OWNER_PREFIX = "local-";
  const CONVERSATION_PATH_PATTERN = /\/c\/([^/?#]+)/;
  const SERVER_ID_PATTERN = /^[0-9a-f-]{36}$/i;
  const VISIBLE_CONTENT_TYPES = new Set(["text", "multimodal_text"]);
  const LABEL_LIMIT = 200;
  const CLOSE_DELAY = 250;
  const EDGE_OFFSET = 16;
  // Earlier history loads one page at a time while the transcript sits at
  // its top, so long conversations need several round trips.
  const SEEK_TIMEOUT = 30000;
  const NATIVE_SCROLL_TIMEOUT = 2000;
  const SETTLE_QUIET = 400;
  const SETTLE_TIMEOUT = 3000;
  const REFETCH_DELAY = 800;
  const REFETCH_ATTEMPTS = 3;
  const LOAD_RETRY_DELAY = 2000;
  const LOAD_RETRIES = 5;
  const HIGHLIGHT_HOLD = 1200;
  const HIGHLIGHT_FADE = 400;
  const desktop = window.matchMedia("(min-width: 1024px)");

  const STRINGS = {
    en: {
      prompt: (number) => `Prompt ${number}`,
      update: "Scheduled update",
      image: "Image",
    },
    zh: {
      prompt: (number) => `提问 ${number}`,
      update: "定时任务更新",
      image: "图片",
    },
  };

  const STYLE = `
    #${ROOT_ID} {
      position: fixed;
      z-index: 20;
      transform: translateY(-50%);
    }
    #${ROOT_ID} .ctoc-shell {
      position: relative;
      display: flex;
      align-items: flex-start;
    }
    #${ROOT_ID} .ctoc-rail {
      width: 36px;
      overflow: hidden;
    }
    #${ROOT_ID} .ctoc-markers {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      padding: 4px 0;
    }
    #${ROOT_ID} .ctoc-marker {
      flex-shrink: 0;
      width: 18px;
      height: 2px;
      padding: 0;
      border: 0;
      border-radius: 9999px;
      background-color: color-mix(
        in srgb,
        var(--color-token-text-tertiary) 60%,
        transparent
      );
      cursor: pointer;
      transition: background-color 150ms cubic-bezier(0.4, 0, 0.2, 1);
    }
    #${ROOT_ID} .ctoc-marker[data-kind="update"] {
      width: 10px;
    }
    #${ROOT_ID} .ctoc-marker:hover {
      background-color: var(--color-token-text-secondary);
    }
    #${ROOT_ID} .ctoc-marker[data-active] {
      background-color: var(--color-token-text-primary);
    }
    #${ROOT_ID} .ctoc-panel {
      position: absolute;
      top: 50%;
      inset-inline-end: 0;
      z-index: 10;
      min-width: 240px;
      max-width: 340px;
      padding: var(--app-menu-gutter, 10px);
      border-radius: 16px;
      background-color: color-mix(
        in oklab,
        var(--color-surface-elevated-secondary) 90%,
        transparent
      );
      box-shadow:
        0 0 0 var(--dropdown-overlay-ring-width, 0.5px)
          var(--color-border-overlay),
        var(--shadow-dropdown-overlay);
      backdrop-filter: blur(var(--blur-sm, 8px));
      transform: translateY(-50%);
      user-select: none;
    }
    #${ROOT_ID} .ctoc-menu {
      display: flex;
      flex-direction: column;
      margin: 0;
      padding: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      list-style: none;
    }
    #${ROOT_ID} .ctoc-item {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      min-height: var(--app-menu-item-height, 36px);
      padding: var(--app-menu-item-padding, 6px 10px);
      border: 0;
      border-radius: 12px;
      background: transparent;
      color: var(--color-token-text-primary);
      font: inherit;
      font-size: var(--text-sm, 14px);
      line-height: 20px;
      text-align: start;
      cursor: pointer;
      outline: none;
    }
    #${ROOT_ID} .ctoc-item:hover,
    #${ROOT_ID} .ctoc-item:focus-visible,
    #${ROOT_ID} .ctoc-item[data-active] {
      background-color: var(--color-background-primary-ghost-hover);
    }
    #${ROOT_ID} .ctoc-time {
      flex-shrink: 0;
      color: var(--color-token-text-tertiary);
      font-variant-numeric: tabular-nums;
    }
    #${ROOT_ID} .ctoc-label {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    ${BUBBLE_SELECTOR}[data-ctoc-highlight] {
      transition: background-color ${HIGHLIGHT_FADE}ms ease;
    }
    ${BUBBLE_SELECTOR}[data-ctoc-highlight="on"] {
      background-color: color-mix(
        in srgb,
        var(--color-background-user-message),
        var(--color-background-accent-action) 30%
      );
    }
  `;

  let root = null;
  let items = [];
  let activeItemId = null;
  let lockedItemId = null;
  let hovered = false;
  let focusTarget = null;
  let closeTimer = 0;
  let updateFrame = 0;
  let activeFrame = 0;
  let jumpController = null;
  let renderedSignature = "";
  let observedScroller = null;
  let accessToken = null;
  let highlightedBubble = null;
  let highlightTimer = 0;
  let turnListWarningShown = false;
  let conversation = createConversationState(null);
  const ownerAliases = new Map();
  const timeFormats = new Map();

  const resizeObserver = new ResizeObserver(() => positionRoot());
  const mediaPointerPattern =
    /\[media pointer=(?:"[^"\n]*"|'[^'\n]*'|[^\]\n]+)\]?/gi;
  const filePointerPattern = /\b(?:sediment|file):\/\/[^\s\]]+/gi;
  const numericEntityPattern = /&#(?:x([0-9a-f]+)|(\d+));/gi;
  const citationPattern = /\uE200[^\uE201]*\uE201/g;
  const lineMarkerPattern = /^\s*(?:#{1,6}\s+|>+\s*|[-*+]\s+)/;
  // App mentions such as deep research render as chips, not as text.
  const appLinkPattern = /\[[^\]\n]*\]\(app:\/\/[^)\n]*\)/g;
  const markdownLinkPattern = /!?\[([^\]\n]*)\]\([^)\n]*\)/g;
  const hardBreakPattern = /\\\s*$/;
  // Escaped punctuation is swapped for private-use stand-ins while markdown
  // syntax is stripped, so the syntax patterns never match it.
  const markdownEscapePattern = /\\([!-/:-@[-`{-~])/g;
  const escapedStandInPattern = /[\uE021-\uE07E]/g;
  const ESCAPE_STAND_IN_OFFSET = 0xe000;
  // A reply to selected text quotes the selections under headings and puts
  // the request, which is all the bubble shows, under the last one.
  const selectionRequestPattern = /^#{1,6}[^\S\n]+My request:[^\S\n]*$/gm;
  const inlineCodePattern = /`([^`\n]+)`/g;
  const emphasisPattern = /(\*\*|~~)(\S(?:.*?\S)?)\1/g;

  function createConversationState(id) {
    return {
      id,
      mapping: null,
      items: [],
      loading: false,
      loadFailures: 0,
      refetchTimer: 0,
      refetchAttempts: new Map(),
      domLabels: new Map(),
    };
  }

  // A new chat first lives at a client-side id (local-…) until the server
  // assigns the real one.
  function getConversationId() {
    const segment = location.pathname.match(CONVERSATION_PATH_PATTERN)?.[1];
    return segment ? decodeURIComponent(segment) : null;
  }

  function getLanguage() {
    return document.documentElement.lang || navigator.language;
  }

  function getStrings() {
    return getLanguage().toLowerCase().startsWith("zh")
      ? STRINGS.zh
      : STRINGS.en;
  }

  function formatTime(timestamp) {
    const language = getLanguage();
    let format = timeFormats.get(language);
    if (!format) {
      format = new Intl.DateTimeFormat(language, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
      timeFormats.set(language, format);
    }
    return format.format(timestamp);
  }

  function truncateLabel(label) {
    return label.length > LABEL_LIMIT
      ? `${label.slice(0, LABEL_LIMIT - 1)}…`
      : label;
  }

  function decodeNumericEntity(match, hex, decimal) {
    const codePoint = Number.parseInt(hex ?? decimal, hex ? 16 : 10);
    return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
  }

  function getFirstLine(text) {
    for (const line of text.split("\n")) {
      const label = line.replace(/\s+/g, " ").trim();
      if (label) return truncateLabel(label);
    }
    return "";
  }

  // Labels read like the rendered message: markdown syntax is dropped and
  // escaped characters, which the composer uses for literal input, are kept.
  function getTextLabel(raw, markdown) {
    let text = raw
      .replace(numericEntityPattern, decodeNumericEntity)
      .replace(mediaPointerPattern, " ")
      .replace(filePointerPattern, " ")
      .replace(citationPattern, "")
      .replace(appLinkPattern, "");
    if (markdown) {
      text = text.replace(markdownEscapePattern, (_, char) =>
        String.fromCharCode(char.charCodeAt(0) + ESCAPE_STAND_IN_OFFSET),
      );
    }

    for (const line of text.split("\n")) {
      let label = line
        .replace(lineMarkerPattern, "")
        .replace(markdownLinkPattern, "$1")
        .replace(inlineCodePattern, "$1")
        .replace(emphasisPattern, "$2");
      if (markdown) {
        label = label
          .replace(hardBreakPattern, "")
          .replace(escapedStandInPattern, (char) =>
            String.fromCharCode(char.charCodeAt(0) - ESCAPE_STAND_IN_OFFSET),
          );
      }
      label = getFirstLine(label);
      if (label) return label;
    }
    return "";
  }

  // A prompt with only attachments has no text bubble.
  function getRenderedPromptLabel(turn) {
    const label = getFirstLine(
      turn.querySelector(BUBBLE_SELECTOR)?.innerText ?? "",
    );
    if (label) return label;
    return turn.querySelector("img") ? getStrings().image : "";
  }

  function getMessageText(message) {
    const parts = message.content?.parts;
    return Array.isArray(parts)
      ? parts.filter((part) => typeof part === "string").join("\n")
      : "";
  }

  function getPromptText(message) {
    const text = getMessageText(message);
    if (!message.metadata?.targeted_reply_source_message_id) return text;
    const heading = Array.from(text.matchAll(selectionRequestPattern)).at(-1);
    return heading ? text.slice(heading.index + heading[0].length) : text;
  }

  function getPromptLabel(message) {
    const label = getTextLabel(
      getPromptText(message),
      message.metadata?.serialization_metadata?.render_format === "markdown",
    );
    if (label) return label;

    const fileNames = (message.metadata?.attachments ?? [])
      .map((attachment) => attachment?.name)
      .filter(Boolean);
    if (fileNames.length > 0) return truncateLabel(fileNames.join(", "));
    if (
      message.content?.parts?.some(
        (part) => part?.content_type === "image_asset_pointer",
      )
    ) {
      return getStrings().image;
    }
    return "";
  }

  function isVisibleUserMessage(message) {
    return (
      message?.author?.role === "user" &&
      VISIBLE_CONTENT_TYPES.has(message.content?.content_type) &&
      !message.metadata?.is_visually_hidden_from_conversation
    );
  }

  // Scheduled tasks post their runs as assistant messages without a prompt.
  function isScheduledMessage(message) {
    return (
      message?.author?.role === "assistant" &&
      Boolean(message.metadata?.async_source) &&
      !message.metadata?.is_visually_hidden_from_conversation
    );
  }

  function getAssistantLabel(message) {
    return message.author?.role === "assistant" &&
      VISIBLE_CONTENT_TYPES.has(message.content?.content_type)
      ? getTextLabel(getMessageText(message), true)
      : "";
  }

  function enableOverflowTitle(label) {
    let measureFrame = 0;

    const cancelMeasurement = () => {
      if (!measureFrame) return;
      cancelAnimationFrame(measureFrame);
      measureFrame = 0;
    };

    label.addEventListener("mouseenter", () => {
      cancelMeasurement();
      measureFrame = requestAnimationFrame(() => {
        measureFrame = 0;
        if (!label.isConnected) return;

        const text = label.textContent;
        if (text && label.scrollWidth > label.clientWidth) {
          label.title = text;
        } else {
          label.removeAttribute("title");
        }
      });
    });
    label.addEventListener("mouseleave", cancelMeasurement);
    label.addEventListener("pointerdown", cancelMeasurement);
  }

  async function getAccessToken(refresh) {
    if (accessToken && !refresh) return accessToken;

    const response = await fetch("/api/auth/session", {
      credentials: "include",
    });
    if (!response.ok) {
      throw new Error(`Session request failed: HTTP ${response.status}`);
    }
    const session = await response.json();
    if (!session?.accessToken) {
      throw new Error("Session response has no access token");
    }
    accessToken = session.accessToken;
    return accessToken;
  }

  async function requestConversation(id) {
    const send = async (refresh) =>
      fetch(`/backend-api/conversation/${id}`, {
        credentials: "include",
        headers: {
          Authorization: `Bearer ${await getAccessToken(refresh)}`,
        },
      });

    let response = await send(false);
    if (response.status === 401) response = await send(true);
    if (!response.ok) {
      const error = new Error(
        `Conversation request failed: HTTP ${response.status}`,
      );
      error.status = response.status;
      error.retryAfter =
        Number(response.headers.get("Retry-After")) * 1000 || 0;
      throw error;
    }
    return response.json();
  }

  async function loadConversation() {
    const state = conversation;
    if (!SERVER_ID_PATTERN.test(state.id ?? "") || state.loading) return;

    state.loading = true;
    try {
      const data = await requestConversation(state.id);
      if (state !== conversation) return;
      state.loadFailures = 0;
      state.mapping = data.mapping;
      state.items = getBranchItems(data.mapping, data.current_node);
      scheduleUpdate();
    } catch (error) {
      // The full conversation endpoint is rate limited separately (429 with
      // Retry-After); rate limits, server errors and network failures pass.
      const transient =
        !error.status || error.status === 429 || error.status >= 500;
      if (
        state === conversation &&
        transient &&
        state.loadFailures < LOAD_RETRIES
      ) {
        const delay =
          error.retryAfter || LOAD_RETRY_DELAY * 2 ** state.loadFailures;
        state.loadFailures += 1;
        console.warn(
          LOG_PREFIX,
          `${error.message}; retrying in ${Math.ceil(delay / 1000)}s`,
        );
        scheduleRefetch(delay);
      } else {
        console.error(LOG_PREFIX, error);
      }
    } finally {
      state.loading = false;
    }
  }

  function scheduleRefetch(delay) {
    const state = conversation;
    if (!state.id || state.refetchTimer) return;

    state.refetchTimer = window.setTimeout(() => {
      state.refetchTimer = 0;
      if (state === conversation) loadConversation();
    }, delay);
  }

  // Entries along the current branch: visible prompts, and the runs of
  // scheduled tasks, which post assistant messages without a prompt.
  function getBranchItems(mapping, leafId) {
    const path = [];
    for (let id = leafId; id; id = mapping[id]?.parent) path.unshift(id);

    const branchItems = [];
    let run = null;
    for (const id of path) {
      const message = mapping[id]?.message;
      if (!message) continue;

      if (isVisibleUserMessage(message)) {
        branchItems.push({
          id,
          kind: "prompt",
          label: getPromptLabel(message),
          time: null,
        });
        run = null;
        continue;
      }

      // A run can post follow-up notices under the same exchange; they stay
      // in the entry of the run.
      const exchange = message.metadata?.turn_exchange_id;
      if (run && exchange && exchange === run.exchange) {
        run.item.label ||= getAssistantLabel(message);
        continue;
      }

      run = null;
      if (!isScheduledMessage(message)) continue;
      const item = {
        id,
        kind: "update",
        label: getAssistantLabel(message),
        title: message.metadata.automation_title || "",
        time: message.create_time ? message.create_time * 1000 : null,
      };
      branchItems.push(item);
      run = { item, exchange };
    }
    return branchItems;
  }

  function getScroller() {
    return Array.from(document.querySelectorAll(SCROLLER_SELECTOR)).find(
      (scroller) => scroller.checkVisibility(),
    );
  }

  function getTurnKey(turn) {
    return turn.getAttribute(TURN_KEY_ATTRIBUTE);
  }

  function isPromptTurn(turn) {
    return turn.querySelector(USER_ROLE_SELECTOR) !== null;
  }

  function getTurnOwner(turn) {
    return turn
      .querySelector(`[${CONVERSATION_ATTRIBUTE}]`)
      ?.getAttribute(CONVERSATION_ATTRIBUTE);
  }

  // Turns of a chat started in this page keep its client-side id as owner
  // until reload; once the chat gets its server id the two are aliased.
  function belongsToConversation(turn) {
    const owner = getTurnOwner(turn);
    if (!owner || owner === conversation.id) return true;
    return ownerAliases.has(owner)
      ? ownerAliases.get(owner) === conversation.id
      : owner.startsWith(LOCAL_OWNER_PREFIX);
  }

  function getKeyedTurns(scroller) {
    return scroller
      ? Array.from(scroller.querySelectorAll(TURN_SELECTOR)).filter(getTurnKey)
      : [];
  }

  function getRenderedTurns(scroller) {
    return getKeyedTurns(scroller).filter(belongsToConversation);
  }

  // Message ids shown inside a turn, starting with the turn key.
  function getTurnMessageIds(turn) {
    const ids = new Set([getTurnKey(turn)]);
    for (const element of turn.querySelectorAll(`[${MESSAGE_IDS_ATTRIBUTE}]`)) {
      for (const id of element.getAttribute(MESSAGE_IDS_ATTRIBUTE).split(/\s+/)) {
        if (id) ids.add(id);
      }
    }
    return Array.from(ids);
  }

  // Elements that start an entry: the turn it opens, or the message inside
  // a turn that ChatGPT merged with an earlier one.
  function getRenderedAnchors(turns, itemIds) {
    const anchors = [];
    for (const turn of turns) {
      const seen = new Set();
      const key = getTurnKey(turn);
      if (itemIds.has(key)) {
        seen.add(key);
        anchors.push({ id: key, element: turn });
      }
      for (const element of turn.querySelectorAll(
        `[${MESSAGE_IDS_ATTRIBUTE}]`,
      )) {
        for (const id of element
          .getAttribute(MESSAGE_IDS_ATTRIBUTE)
          .split(/\s+/)) {
          if (!itemIds.has(id) || seen.has(id)) continue;
          seen.add(id);
          anchors.push({ id, element });
        }
      }
    }
    return anchors;
  }

  function findAnchorElement(scroller, id) {
    const escaped = CSS.escape(id);
    return (
      scroller.querySelector(
        `${TURN_SELECTOR}[${TURN_KEY_ATTRIBUTE}="${escaped}"]`,
      ) ?? scroller.querySelector(`[${MESSAGE_IDS_ATTRIBUTE}~="${escaped}"]`)
    );
  }

  // Turns created after the last fetch are listed from the page until a
  // refetch brings them into the mapping. The server may store a new message
  // only after the page shows it, so each one is retried a few times.
  function collectRenderedTurns(turns) {
    const { mapping, domLabels, refetchAttempts } = conversation;
    let attempt = -1;

    for (const turn of turns) {
      const key = getTurnKey(turn);
      if (mapping?.[key]) continue;
      if (!domLabels.has(key) && isPromptTurn(turn)) {
        const label = getRenderedPromptLabel(turn);
        if (label) domLabels.set(key, label);
      }
      const attempts = refetchAttempts.get(key) ?? 0;
      if (
        mapping &&
        !conversation.loading &&
        !conversation.refetchTimer &&
        attempts < REFETCH_ATTEMPTS
      ) {
        refetchAttempts.set(key, attempts + 1);
        attempt = Math.max(attempt, attempts);
      }
    }

    if (attempt >= 0) scheduleRefetch(REFETCH_DELAY * 2 ** attempt);
  }

  function buildItems(turns) {
    const { mapping, domLabels } = conversation;
    const nextItems = [...conversation.items];
    const itemIds = new Set(nextItems.map((item) => item.id));
    const indexOf = (id) => nextItems.findIndex((item) => item.id === id);

    let previousId = null;
    let waiting = [];
    for (const turn of turns) {
      const key = getTurnKey(turn);
      if (mapping?.[key]) {
        const ids = getTurnMessageIds(turn).filter((id) => itemIds.has(id));
        if (ids.length === 0) continue;
        nextItems.splice(indexOf(ids[0]), 0, ...waiting);
        waiting = [];
        previousId = ids[ids.length - 1];
        continue;
      }

      const item = {
        id: key,
        kind: isPromptTurn(turn) ? "prompt" : "update",
        label: domLabels.get(key) || "",
        time: null,
      };
      itemIds.add(key);
      if (previousId) {
        nextItems.splice(indexOf(previousId) + 1, 0, item);
        previousId = key;
      } else {
        waiting.push(item);
      }
    }
    nextItems.push(...waiting);
    return nextItems;
  }

  function getItemLabel(item, index) {
    if (item.label) return item.label;
    if (item.title) return item.title;
    const strings = getStrings();
    return item.kind === "update" ? strings.update : strings.prompt(index + 1);
  }

  function isPanelOpen() {
    return (
      items.length > 0 &&
      (hovered ||
        (focusTarget instanceof HTMLElement && focusTarget.isConnected))
    );
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = STYLE;
    document.head.append(style);
  }

  function removeRoot() {
    window.clearTimeout(closeTimer);
    closeTimer = 0;
    root?.remove();
    root = null;
    hovered = false;
    focusTarget = null;
    renderedSignature = "";
    items = [];
    cancelJump();
  }

  function ensureRoot() {
    if (root?.isConnected) return root;

    ensureStyle();
    root = document.createElement("div");
    root.id = ROOT_ID;

    root.addEventListener("mouseenter", () => {
      window.clearTimeout(closeTimer);
      closeTimer = 0;
      if (hovered) return;
      hovered = true;
      renderView();
    });

    root.addEventListener("mouseleave", () => {
      window.clearTimeout(closeTimer);
      closeTimer = window.setTimeout(() => {
        hovered = false;
        renderView();
      }, CLOSE_DELAY);
    });

    root.addEventListener("focusin", (event) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.matches(":focus-visible")
      ) {
        focusTarget = event.target;
        renderView();
      }
    });

    root.addEventListener("focusout", (event) => {
      if (
        event.relatedTarget instanceof Node &&
        root?.contains(event.relatedTarget)
      ) {
        return;
      }
      focusTarget = null;
      renderView();
    });

    document.body.append(root);
    return root;
  }

  function positionRoot() {
    const scroller = getScroller();
    if (!root || !scroller) return;

    const rect = scroller.getBoundingClientRect();
    root.style.top = `${rect.top + rect.height / 2}px`;
    root.style.right = `${
      document.documentElement.clientWidth - rect.right + EDGE_OFFSET
    }px`;
  }

  function getMaxHeight() {
    const height = getScroller()?.getBoundingClientRect().height;
    return Number.isFinite(height) && height > 0
      ? `${height / 2}px`
      : "50lvh";
  }

  function revealWithin(container, element) {
    if (!container || !element) return;

    const containerRect = container.getBoundingClientRect();
    const elementRect = element.getBoundingClientRect();
    if (elementRect.top < containerRect.top) {
      container.scrollTop += elementRect.top - containerRect.top;
    } else if (elementRect.bottom > containerRect.bottom) {
      container.scrollTop += elementRect.bottom - containerRect.bottom;
    }
  }

  function setActiveItem(id) {
    if (!id || activeItemId === id) return;
    activeItemId = id;
    applyActiveState();
  }

  function applyActiveState() {
    if (!root) return;

    const markers = Array.from(root.querySelectorAll(".ctoc-marker"));
    const menuButtons = Array.from(root.querySelectorAll(".ctoc-item"));
    const activeIndex = items.findIndex((item) => item.id === activeItemId);

    markers.forEach((marker, index) => {
      marker.toggleAttribute("data-active", index === activeIndex);
    });
    menuButtons.forEach((button, index) => {
      button.toggleAttribute("data-active", index === activeIndex);
    });

    revealWithin(root.querySelector(".ctoc-rail"), markers[activeIndex]);
    revealWithin(root.querySelector(".ctoc-menu"), menuButtons[activeIndex]);
  }

  function clearHighlight() {
    window.clearTimeout(highlightTimer);
    highlightTimer = 0;
    highlightedBubble?.removeAttribute("data-ctoc-highlight");
    highlightedBubble = null;
  }

  function highlightBubble(bubble) {
    clearHighlight();
    highlightedBubble = bubble;
    bubble.setAttribute("data-ctoc-highlight", "on");
    highlightTimer = window.setTimeout(() => {
      bubble.setAttribute("data-ctoc-highlight", "off");
      highlightTimer = window.setTimeout(clearHighlight, HIGHLIGHT_FADE);
    }, HIGHLIGHT_HOLD);
  }

  // ChatGPT keeps the transcript clear of its header fade with this padding.
  function getTopInset(scroller) {
    const rect = scroller.getBoundingClientRect();
    const padding =
      Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
    const headerBottom =
      document.querySelector(HEADER_SELECTOR)?.getBoundingClientRect()
        .bottom ?? rect.top;
    return Math.max(padding, headerBottom - rect.top);
  }

  // The transcript is virtualized: only turns near the viewport are in the
  // DOM. Its React owner exposes the API ChatGPT uses for its own in-thread
  // search, which positions unrendered turns from its layout in one step.
  function getTurnListApi(scroller) {
    const turn = scroller.querySelector(TURN_SELECTOR);
    if (!turn) return null;

    try {
      const fiberKey = Object.keys(turn).find((key) =>
        key.startsWith("__reactFiber$"),
      );
      for (let fiber = fiberKey && turn[fiberKey]; fiber; fiber = fiber.return) {
        for (
          let hook = fiber.memoizedState;
          hook && typeof hook === "object" && "next" in hook;
          hook = hook.next
        ) {
          const api = hook.memoizedState;
          if (
            typeof api?.scrollToKey === "function" &&
            typeof api.getEntryGeometry === "function" &&
            api.getEntryGeometry(getTurnKey(turn))
          ) {
            return api;
          }
        }
      }
    } catch (error) {
      console.warn(LOG_PREFIX, error);
    }

    if (!turnListWarningShown) {
      turnListWarningShown = true;
      console.warn(
        LOG_PREFIX,
        "Turn list API not found; jumping by scrolling instead.",
      );
    }
    return null;
  }

  // The turn holding a message starts at the nearest ancestor that is a turn
  // key. Turns load newest first, so no match means the message is in
  // history that has not loaded yet.
  function resolveTurnKey(api, id) {
    const { mapping } = conversation;
    for (let current = id; current; current = mapping?.[current]?.parent) {
      if (api.getEntryGeometry(current)) return current;
    }
    return null;
  }

  function getJumpTarget(turn, id) {
    return getTurnKey(turn) === id
      ? turn
      : (turn.querySelector(
          `[${MESSAGE_IDS_ATTRIBUTE}~="${CSS.escape(id)}"]`,
        ) ?? turn);
  }

  // Returns true once the target sits at the inset or cannot move further.
  function alignTarget(scroller, target) {
    const delta =
      target.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      getTopInset(scroller);
    if (Math.abs(delta) <= 1) return true;

    const before = scroller.scrollTop;
    scroller.scrollTop = before + delta;
    return Math.abs(scroller.scrollTop - before) < 1;
  }

  function stepToward(scroller, id) {
    const indexById = new Map(items.map((item, index) => [item.id, index]));
    const anchors = getRenderedAnchors(
      getRenderedTurns(scroller),
      new Set(indexById.keys()),
    );
    const rect = scroller.getBoundingClientRect();

    if (anchors.length === 0) {
      scroller.scrollTop -= rect.height;
      return;
    }

    const first = anchors[0];
    const last = anchors[anchors.length - 1];
    if (indexById.get(id) < indexById.get(first.id)) {
      scroller.scrollTop +=
        Math.min(first.element.getBoundingClientRect().top - rect.bottom, 0) -
        1;
    } else {
      const lastTurn = last.element.closest(TURN_SELECTOR) ?? last.element;
      scroller.scrollTop +=
        Math.max(lastTurn.getBoundingClientRect().bottom - rect.top, 0) + 1;
    }
  }

  const nextFrame = () =>
    new Promise((resolve) => requestAnimationFrame(resolve));
  const delay = (milliseconds) =>
    new Promise((resolve) => window.setTimeout(resolve, milliseconds));

  function isHistoryComplete(api) {
    return items.length > 0 && resolveTurnKey(api, items[0].id) !== null;
  }

  // Scrolls an unrendered turn to the inset from its position in the turn
  // list layout, measured against any rendered turn.
  function placeByGeometry(scroller, api, turnKey) {
    const target = api.getEntryGeometry(turnKey);
    if (!target) return false;

    for (const turn of getKeyedTurns(scroller)) {
      const reference = api.getEntryGeometry(getTurnKey(turn));
      if (!reference) continue;
      const top =
        turn.getBoundingClientRect().top - reference.startPx + target.startPx;
      scroller.scrollTop +=
        top - scroller.getBoundingClientRect().top - getTopInset(scroller);
      return true;
    }
    return false;
  }

  // After landing, turns around the target get measured for the first time,
  // and ChatGPT compensates its scroll position for them, which shifts the
  // target or pushes it out of the rendered range. It is kept at the inset
  // until the transcript layout stays quiet, correcting each layout commit
  // from a mutation callback before it paints.
  async function jumpTo(id, signal) {
    const startedAt = performance.now();
    let api = null;
    let turnKey = null;
    let scrollFallback = false;
    let settleStartedAt = 0;
    let lastLayoutAt = 0;
    let aligned = false;
    let highlighted = false;

    const settle = (scroller) => {
      const target = findAnchorElement(scroller, id);
      aligned = Boolean(target) && alignTarget(scroller, target);
      if (!target) {
        if (turnKey) placeByGeometry(scroller, api, turnKey);
      } else if (aligned && !highlighted) {
        highlighted = true;
        const bubble = target.querySelector(BUBBLE_SELECTOR);
        if (bubble) highlightBubble(bubble);
      }
    };
    const layoutObserver = new MutationObserver(() => {
      const scroller = getScroller();
      if (signal.aborted || !scroller) return;
      lastLayoutAt = performance.now();
      settle(scroller);
    });
    const startSettling = (scroller) => {
      settleStartedAt = performance.now();
      lastLayoutAt = settleStartedAt;
      layoutObserver.observe(scroller, {
        attributes: true,
        attributeFilter: ["style"],
        childList: true,
        subtree: true,
      });
    };

    try {
      while (!signal.aborted && performance.now() - startedAt < SEEK_TIMEOUT) {
        const scroller = getScroller();
        if (!scroller) return;

        if (!turnKey && !scrollFallback) {
          api = getTurnListApi(scroller);
          const key = api && resolveTurnKey(api, id);
          const complete = api && isHistoryComplete(api);
          if (!api || (!key && complete)) {
            scrollFallback = true;
          } else if (
            key &&
            (complete ||
              api.getEntryGeometry(key).startPx >= scroller.clientHeight)
          ) {
            turnKey = key;
            await Promise.race([
              api.scrollToKey(key, (turn) => getJumpTarget(turn, id), {
                align: "top",
                viewportOffsetPx: getTopInset(scroller),
                signal,
              }),
              delay(NATIVE_SCROLL_TIMEOUT),
            ]);
            startSettling(scroller);
          } else {
            // The entry is in history that has not loaded yet, or so close to
            // its edge that landing there would load the next page under it.
            scroller.scrollTop = 0;
          }
        } else if (scrollFallback && !findAnchorElement(scroller, id)) {
          stepToward(scroller, id);
        } else {
          if (!settleStartedAt) startSettling(scroller);
          settle(scroller);
          const now = performance.now();
          if (
            (aligned && now - lastLayoutAt >= SETTLE_QUIET) ||
            now - settleStartedAt >= SETTLE_TIMEOUT
          ) {
            return;
          }
        }
        await nextFrame();
      }
    } finally {
      layoutObserver.disconnect();
    }
  }

  function cancelJump() {
    jumpController?.abort();
    jumpController = null;
  }

  function selectItem(id) {
    cancelJump();
    setActiveItem(id);
    lockedItemId = id;

    const controller = new AbortController();
    jumpController = controller;
    jumpTo(id, controller.signal)
      .catch((error) => {
        if (!controller.signal.aborted) console.error(LOG_PREFIX, error);
      })
      .finally(() => {
        if (jumpController === controller) jumpController = null;
      });
  }

  function renderView() {
    if (!root?.isConnected) return;

    const maxHeight = getMaxHeight();
    const shell = document.createElement("div");
    shell.className = "ctoc-shell";

    const rail = document.createElement("div");
    rail.className = "ctoc-rail";
    rail.style.maxHeight = maxHeight;

    const markerList = document.createElement("div");
    markerList.className = "ctoc-markers";

    items.forEach((item, index) => {
      const label = getItemLabel(item, index);
      const marker = document.createElement("button");
      marker.type = "button";
      marker.className = "ctoc-marker";
      marker.dataset.kind = item.kind;
      marker.setAttribute(
        "aria-label",
        item.time ? `${formatTime(item.time)} ${label}` : label,
      );
      marker.addEventListener("click", () => selectItem(item.id));
      markerList.append(marker);
    });

    rail.append(markerList);
    shell.append(rail);

    if (isPanelOpen()) {
      const panel = document.createElement("div");
      panel.className = "ctoc-panel";

      const menu = document.createElement("ul");
      menu.className = "ctoc-menu";
      menu.style.maxHeight = maxHeight;

      items.forEach((item, index) => {
        const listItem = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ctoc-item";
        button.addEventListener("click", () => selectItem(item.id));

        if (item.time) {
          const time = document.createElement("span");
          time.className = "ctoc-time";
          time.textContent = formatTime(item.time);
          button.append(time);
        }

        const label = document.createElement("span");
        label.className = "ctoc-label";
        label.textContent = getItemLabel(item, index);
        enableOverflowTitle(label);

        button.append(label);
        listItem.append(button);
        menu.append(listItem);
      });

      panel.append(menu);
      shell.append(panel);
    }

    root.replaceChildren(shell);
    applyActiveState();
  }

  // A selected entry stays active while it is in view, so a short turn
  // below the reading line keeps the entry the reader asked for. Scrolling
  // it out of view by any means hands tracking back to the reading line.
  function isLockedInView(scroller) {
    if (!items.some((item) => item.id === lockedItemId)) return false;
    if (jumpController) return true;

    const target = findAnchorElement(scroller, lockedItemId);
    if (!target) return false;
    const rect = scroller.getBoundingClientRect();
    const top = target.getBoundingClientRect().top;
    return top >= rect.top && top < rect.bottom;
  }

  function updateActive() {
    activeFrame = 0;
    if (!root) return;

    const scroller = getScroller();
    if (!scroller) return;
    if (lockedItemId) {
      if (isLockedInView(scroller)) {
        setActiveItem(lockedItemId);
        return;
      }
      lockedItemId = null;
    }
    const anchors = getRenderedAnchors(
      getRenderedTurns(scroller),
      new Set(items.map((item) => item.id)),
    );
    if (anchors.length === 0) return;

    // The last entries can never scroll up to the middle, so the reading
    // line moves down as the end approaches and reaches the bottom there.
    const rect = scroller.getBoundingClientRect();
    const half = rect.height / 2;
    const remaining =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    const readingLine =
      rect.top + half + half * Math.max(0, 1 - remaining / half);
    if (anchors[0].element.getBoundingClientRect().top > readingLine) {
      const index = items.findIndex((item) => item.id === anchors[0].id);
      setActiveItem(items[Math.max(index - 1, 0)].id);
      return;
    }

    let active = anchors[0];
    for (const anchor of anchors) {
      if (anchor.element.getBoundingClientRect().top > readingLine) break;
      active = anchor;
    }
    setActiveItem(active.id);
  }

  function scheduleActiveUpdate() {
    if (activeFrame) return;
    activeFrame = requestAnimationFrame(updateActive);
  }

  function checkForNavigation() {
    const id = getConversationId();
    if (id === conversation.id) return false;

    if (conversation.id?.startsWith(LOCAL_OWNER_PREFIX) && id) {
      ownerAliases.set(conversation.id, id);
    }
    window.clearTimeout(conversation.refetchTimer);
    conversation = createConversationState(id);
    activeItemId = null;
    lockedItemId = null;
    removeRoot();
    loadConversation();
    return true;
  }

  function update() {
    updateFrame = 0;
    checkForNavigation();

    const scroller = getScroller();
    if (scroller !== observedScroller) {
      if (observedScroller) resizeObserver.unobserve(observedScroller);
      if (scroller) resizeObserver.observe(scroller);
      observedScroller = scroller;
    }

    if (!desktop.matches || !scroller) {
      removeRoot();
      return;
    }

    const turns = getRenderedTurns(scroller);
    collectRenderedTurns(turns);
    const nextItems = buildItems(turns);
    if (nextItems.length === 0) {
      removeRoot();
      return;
    }

    items = nextItems;
    ensureRoot();
    positionRoot();
    const signature = items
      .map(
        (item, index) =>
          `${item.id}:${item.kind}:${item.time}:${getItemLabel(item, index)}`,
      )
      .join("|");
    if (signature !== renderedSignature) {
      renderedSignature = signature;
      renderView();
    }
    updateActive();
  }

  function scheduleUpdate() {
    if (updateFrame) return;
    updateFrame = requestAnimationFrame(update);
  }

  function isOwnMutation(mutation) {
    const target =
      mutation.target instanceof Element
        ? mutation.target
        : mutation.target.parentElement;
    return Boolean(target?.closest(`#${ROOT_ID}`));
  }

  function releaseJump(event) {
    if (!(event.target instanceof Node)) return;
    if (root?.contains(event.target)) return;
    if (!getScroller()?.contains(event.target)) return;
    cancelJump();
    if (lockedItemId) {
      lockedItemId = null;
      scheduleActiveUpdate();
    }
  }

  new MutationObserver((mutations) => {
    if (mutations.every(isOwnMutation)) return;
    scheduleUpdate();
  }).observe(document.body, {
    characterData: true,
    childList: true,
    subtree: true,
  });

  document.addEventListener(
    "scroll",
    (event) => {
      if (
        event.target instanceof Element &&
        event.target.matches(SCROLLER_SELECTOR)
      ) {
        scheduleActiveUpdate();
      }
    },
    { capture: true, passive: true },
  );
  for (const type of ["wheel", "touchstart", "keydown", "pointerdown"]) {
    document.addEventListener(type, releaseJump, {
      capture: true,
      passive: true,
    });
  }
  desktop.addEventListener("change", scheduleUpdate);
  window.addEventListener("popstate", scheduleUpdate);
  window.addEventListener("pageshow", scheduleUpdate);
  window.addEventListener("resize", () => {
    positionRoot();
    if (root) renderView();
  });
  window.setInterval(() => {
    if (checkForNavigation()) scheduleUpdate();
  }, 500);

  scheduleUpdate();
})();
