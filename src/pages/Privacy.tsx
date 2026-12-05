export default function Privacy() {
  return (
    <article className="prose">
      <h1>How privacy works here</h1>
      <p>
        Localdesk is a static website: some HTML, CSS and JavaScript. When you open a tool, your browser downloads that
        code once. After that, every file you drop in is read and processed by your own device, in memory. There is no
        server that receives files, and there is no analytics or tracking script.
      </p>
      <h2>Check it yourself</h2>
      <ol>
        <li>Open your browser's developer tools (F12) and switch to the <b>Network</b> tab.</li>
        <li>Use any tool on a real file.</li>
        <li>You will see no request carrying your file. You can also switch on airplane mode first; the tools still work.</li>
      </ol>
      <h2>Offline</h2>
      <p>
        After your first visit, the site caches itself so it opens without a connection. On most browsers you can also
        install it as an app from the address bar.
      </p>
      <h2>File Vault details</h2>
      <p>
        Files are encrypted with AES-256-GCM. The key comes from your password via PBKDF2-SHA-256 with 600,000
        iterations and a random 16-byte salt. If you forget the password, the file cannot be recovered by anyone.
      </p>
    </article>
  );
}
