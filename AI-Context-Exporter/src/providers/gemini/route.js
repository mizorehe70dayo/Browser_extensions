(() => {
  const origin = "https://gemini.google.com";
  const routes = globalThis.AIContextProviderRoutes ??= {};
  routes.gemini = Object.freeze({
    id: "gemini", origin,
    parseUrl(value) {
      let url;
      try { url = new URL(value); } catch { return null; }
      if (url.origin !== origin) return null;
      const match = /^\/(?:u\/\d+\/)?share\/([a-zA-Z0-9_-]{8,128})\/?$/.exec(url.pathname);
      if (!match || match[1] === "continue") return null;
      const shareId = match[1];
      return {
        provider: "gemini", platform: "Gemini", filenamePrefix: "Gemini", shareId,
        shareUrl: `${origin}/share/${shareId}`,
        endpoint: `${origin}/_/BardChatUi/data/batchexecute?rpcids=ujx1Bf`
      };
    }
  });
})();
