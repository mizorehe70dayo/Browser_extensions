(() => {
  const origin = "https://www.doubao.com";
  const routes = globalThis.AIContextProviderRoutes ??= {};
  routes.doubao = Object.freeze({
    id: "doubao", origin,
    parseUrl(value) {
      let url;
      try { url = new URL(value); } catch { return null; }
      const match = /^\/thread\/([a-zA-Z0-9_-]{6,128})\/?$/.exec(url.pathname);
      if (url.origin !== origin || !match) return null;
      return { provider: "doubao", platform: "豆包", filenamePrefix: "Doubao", shareId: match[1],
        shareUrl: `${origin}/thread/${match[1]}`, endpoint: `${origin}/thread/${match[1]}` };
    }
  });
})();
