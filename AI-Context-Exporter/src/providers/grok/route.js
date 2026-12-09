(() => {
  const origin = "https://grok.com";
  const routes = globalThis.AIContextProviderRoutes ??= {};
  routes.grok = Object.freeze({
    id: "grok", origin,
    parseUrl(value) {
      let url;
      try { url = new URL(value); } catch { return null; }
      if (url.origin !== origin) return null;
      const match = /^\/share\/([^/?#]+)\/?$/.exec(url.pathname);
      if (!match) return null;
      let shareId;
      try { shareId = decodeURIComponent(match[1]); } catch { return null; }
      if (!/^[a-zA-Z0-9_=-]{6,256}$/.test(shareId)) return null;
      const encoded = encodeURIComponent(shareId);
      return {
        provider: "grok", platform: "Grok", filenamePrefix: "grok", shareId,
        shareUrl: `${origin}/share/${encoded}`,
        endpoint: `${origin}/rest/app-chat/share_links/${encoded}`
      };
    }
  });
})();
