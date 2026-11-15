// Shared between classic content scripts and extension ES modules.
(() => {
  const origin = "https://agentmore.chatglm.cn";
  const routes = globalThis.AIContextProviderRoutes ??= {};
  routes.agentmore = Object.freeze({
    id: "agentmore", origin,
    parseUrl(value) {
      let url;
      try { url = new URL(value); } catch { return null; }
      if (url.origin !== origin || !/^\/shareDetail\/[a-f0-9]{24}\/[a-f0-9]{24}\/?$/i.test(url.pathname)) return null;
      const shareId = url.searchParams.get("share_conversation_id");
      if (!shareId || !/^[a-f0-9]{24}$/i.test(shareId)) return null;
      return { provider: "agentmore", platform: "智谱 AgentMore", filenamePrefix: "AgentMore", shareId,
        shareUrl: `${origin}${url.pathname}?share_conversation_id=${shareId}`,
        endpoint: `${origin}/chatglm/agent-api/share/conversation/info/${shareId}` };
    }
  });
})();
