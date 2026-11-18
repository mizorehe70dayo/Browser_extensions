(() => {
  const origin = "https://chat.deepseek.com";
  const routes = globalThis.AIContextProviderRoutes ??= {};
  routes.deepseek = Object.freeze({
    id: "deepseek", origin,
    parseUrl(value) {
      let url;
      try { url = new URL(value); } catch { return null; }
      const match = /^\/share\/([a-zA-Z0-9_-]{6,128})\/?$/.exec(url.pathname);
      if (url.origin !== origin || !match) return null;
      return { provider: "deepseek", platform: "DeepSeek", filenamePrefix: "DeepSeek", shareId: match[1],
        shareUrl: `${origin}/share/${match[1]}`, endpoint: `${origin}/api/v0/share/content?share_id=${encodeURIComponent(match[1])}` };
    }
  });
})();
