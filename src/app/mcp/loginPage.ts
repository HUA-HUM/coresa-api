const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ] ?? char,
  );

/** La pantalla donde se pone usuario y clave para conectar Claude. */
export function loginPage(params: {
  request: string;
  clientName: string;
  redirectHost: string;
  error?: string;
  username?: string;
}): string {
  const error = params.error
    ? `<p class="error" role="alert">${escape(params.error)}</p>`
    : '';
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Conectar con coresa-api</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: Canvas; color: CanvasText; }
  main { width: min(360px, 90vw); }
  h1 { font-size: 1.25rem; margin: 0 0 .25rem; }
  p { margin: 0 0 1rem; line-height: 1.4; opacity: .8; }
  label { display: block; font-size: .875rem; margin: .75rem 0 .25rem; }
  input { box-sizing: border-box; width: 100%; padding: .6rem .7rem; font: inherit; border: 1px solid GrayText; border-radius: 8px; }
  button { margin-top: 1.25rem; width: 100%; padding: .7rem; font: inherit; font-weight: 600; border: 0; border-radius: 8px; background: #1f4e78; color: #fff; cursor: pointer; }
  .error { color: #b3261e; opacity: 1; font-weight: 600; }
  .note { font-size: .8rem; margin-top: 1rem; }
</style>
</head>
<body>
<main>
  <h1>Conectar con coresa-api</h1>
  <p><strong>${escape(params.clientName)}</strong> pide acceso para leer el catálogo y manejar el publicador en tu nombre.</p>
  ${error}
  <form method="post" action="/oauth/login" autocomplete="on">
    <input type="hidden" name="request" value="${escape(params.request)}">
    <label for="username">Usuario</label>
    <input id="username" name="username" autocomplete="username" required value="${escape(params.username ?? '')}">
    <label for="password">Clave</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required>
    <button type="submit">Conectar</button>
  </form>
  <p class="note">Después de entrar vas a volver a ${escape(params.redirectHost)}.</p>
</main>
</body>
</html>`;
}
