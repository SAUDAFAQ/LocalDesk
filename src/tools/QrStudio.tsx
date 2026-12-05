import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Field, Notice, Tabs, ToolHeader } from '../components/ui';
import { downloadBlob, embedded } from '../lib/files';

type Mode = 'text' | 'wifi' | 'email' | 'phone';
type Ecc = 'L' | 'M' | 'Q' | 'H';

// Wi-Fi QR strings need \ ; , : " escaped.
const esc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');

export default function QrStudio() {
  const [mode, setMode] = useState<Mode>('text');
  const [text, setText] = useState('https://example.com');
  const [ssid, setSsid] = useState('');
  const [wpass, setWpass] = useState('');
  const [sec, setSec] = useState<'WPA' | 'WEP' | 'nopass'>('WPA');
  const [hidden, setHidden] = useState(false);
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [phone, setPhone] = useState('');
  const [dark, setDark] = useState('#1f1a17');
  const [light, setLight] = useState('#ffffff');
  const [ecc, setEcc] = useState<Ecc>('M');
  const [size, setSize] = useState(512);
  const [cardTitle, setCardTitle] = useState('Guest Wi-Fi');
  const [cardUrl, setCardUrl] = useState('');
  const [err, setErr] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);

  const payload = useMemo(() => {
    switch (mode) {
      case 'text':
        return text;
      case 'wifi':
        if (!ssid) return '';
        return `WIFI:T:${sec};S:${esc(ssid)};${sec !== 'nopass' ? `P:${esc(wpass)};` : ''}${hidden ? 'H:true;' : ''};`;
      case 'email': {
        if (!email) return '';
        const q = new URLSearchParams();
        if (subject) q.set('subject', subject);
        if (body) q.set('body', body);
        const qs = q.toString().replace(/\+/g, '%20');
        return `mailto:${email}${qs ? `?${qs}` : ''}`;
      }
      case 'phone':
        return phone ? `tel:${phone.replace(/[^\d+]/g, '')}` : '';
    }
  }, [mode, text, ssid, wpass, sec, hidden, email, subject, body, phone]);

  const opts = { errorCorrectionLevel: ecc, margin: 2, width: size, color: { dark, light } };

  useEffect(() => {
    setErr('');
    if (!canvas.current) return;
    if (!payload) {
      canvas.current.getContext('2d')?.clearRect(0, 0, canvas.current.width, canvas.current.height);
      return;
    }
    QRCode.toCanvas(canvas.current, payload, opts).catch(() => setErr('That is too much content for one QR code. Try shortening it or lowering error correction.'));
  }, [payload, dark, light, ecc, size]); // eslint-disable-line

  // Printable Wi-Fi card
  useEffect(() => {
    if (mode !== 'wifi' || !ssid) return setCardUrl('');
    makeWifiCard({ payload, title: cardTitle, ssid, password: sec === 'nopass' ? '' : wpass }).then(setCardUrl).catch(() => setCardUrl(''));
  }, [mode, payload, cardTitle, ssid, wpass, sec]);

  const fileBase = mode === 'wifi' ? `wifi-${ssid || 'network'}` : 'qr-code';

  const savePng = () => canvas.current?.toBlob((b) => b && downloadBlob(b, `${fileBase}.png`));
  const saveSvg = async () => {
    const svg = await QRCode.toString(payload, { ...opts, type: 'svg' });
    downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `${fileBase}.svg`);
  };
  const printCard = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    const safe = cardTitle.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
    w.document.write(`<title>${safe}</title><style>@page{margin:12mm}body{margin:0;display:grid;place-items:center;min-height:100vh}img{width:90mm}</style><img src="${cardUrl}" onload="setTimeout(()=>{print()},200)">`);
    w.document.close();
  };

  return (
    <div>
      <ToolHeader title="QR & Wi-Fi Cards" intro="Make a QR code for a link, some text, an email or a phone number. For Wi-Fi, guests scan the code to join, and you can print a card to leave on the table." />
      <Tabs
        tabs={[{ id: 'text', label: 'Link or text' }, { id: 'wifi', label: 'Wi-Fi' }, { id: 'email', label: 'Email' }, { id: 'phone', label: 'Phone' }]}
        value={mode}
        onChange={setMode}
      />
      <div className="grid2">
        <div className="panel stack">
          {mode === 'text' && (
            <Field label="Link or text">
              <textarea style={{ minHeight: 110, fontFamily: 'var(--sans)' }} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
          )}
          {mode === 'wifi' && (
            <div className="controls">
              <Field label="Network name (SSID)"><input type="text" value={ssid} onChange={(e) => setSsid(e.target.value)} /></Field>
              <Field label="Security">
                <select value={sec} onChange={(e) => setSec(e.target.value as typeof sec)}>
                  <option value="WPA">WPA / WPA2 / WPA3</option>
                  <option value="WEP">WEP</option>
                  <option value="nopass">None (open)</option>
                </select>
              </Field>
              {sec !== 'nopass' && <Field label="Password" wide><input type="text" value={wpass} onChange={(e) => setWpass(e.target.value)} /></Field>}
              <Field label="Card title" wide><input type="text" value={cardTitle} onChange={(e) => setCardTitle(e.target.value)} /></Field>
              <label className="check"><input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Hidden network</label>
            </div>
          )}
          {mode === 'email' && (
            <div className="controls">
              <Field label="To" wide><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
              <Field label="Subject" wide><input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
              <Field label="Message" wide><textarea style={{ minHeight: 90, fontFamily: 'var(--sans)' }} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
            </div>
          )}
          {mode === 'phone' && <Field label="Phone number"><input type="text" placeholder="+49 30 1234567" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>}

          <div className="label" style={{ marginTop: 8 }}>Style</div>
          <div className="controls">
            <Field label="Code colour"><input type="color" value={dark} onChange={(e) => setDark(e.target.value)} /></Field>
            <Field label="Background"><input type="color" value={light} onChange={(e) => setLight(e.target.value)} /></Field>
            <Field label="Error correction">
              <select value={ecc} onChange={(e) => setEcc(e.target.value as Ecc)}>
                <option value="L">Low (7%)</option>
                <option value="M">Medium (15%)</option>
                <option value="Q">High (25%)</option>
                <option value="H">Highest (30%)</option>
              </select>
            </Field>
            <Field label={`Size: ${size}px`}><input type="range" min={128} max={1024} step={32} value={size} onChange={(e) => setSize(+e.target.value)} /></Field>
          </div>
        </div>

        <div className="panel qr-preview">
          <canvas ref={canvas} style={{ width: 280, height: 280, display: payload ? 'block' : 'none' }} />
          {!payload && <p className="muted">Fill in the details to see your code.</p>}
          {err && <Notice kind="error">{err}</Notice>}
          <div className="row" style={{ justifyContent: 'center' }}>
            <button className="btn" onClick={savePng} disabled={!payload || !!err}>Download PNG</button>
            <button className="btn ghost" onClick={saveSvg} disabled={!payload || !!err}>Download SVG</button>
          </div>
          {cardUrl && (
            <>
              <div className="label" style={{ marginTop: 10 }}>Printable card</div>
              <img src={cardUrl} alt="Wi-Fi card preview" style={{ width: 220 }} />
              <div className="row" style={{ justifyContent: 'center' }}>
                <button className="btn ghost small" onClick={() => fetch(cardUrl).then((r) => r.blob()).then((b) => downloadBlob(b, `${fileBase}-card.png`))}>Download card</button>
                {!embedded && <button className="btn ghost small" onClick={printCard}>Print card</button>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

async function makeWifiCard({ payload, title, ssid, password }: { payload: string; title: string; ssid: string; password: string }) {
  const W = 1000, H = 1400;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  await document.fonts.ready;

  ctx.fillStyle = '#f4efe6';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#1f1a17';
  ctx.lineWidth = 6;
  ctx.strokeRect(40, 40, W - 80, H - 80);

  ctx.fillStyle = '#e2582b';
  ctx.font = '600 30px "IBM Plex Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SCAN TO JOIN', W / 2, 150);

  ctx.fillStyle = '#1f1a17';
  ctx.font = '400 84px Fraunces, Georgia, serif';
  ctx.fillText(fit(ctx, title, W - 160), W / 2, 250);

  const qr = document.createElement('canvas');
  await QRCode.toCanvas(qr, payload, { width: 620, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1f1a17', light: '#ffffff' } });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(W / 2 - 340, 310, 680, 680);
  ctx.drawImage(qr, W / 2 - 310, 340, 620, 620);

  const line = (label: string, value: string, y: number) => {
    ctx.fillStyle = '#8a7f75';
    ctx.font = '600 26px "IBM Plex Sans", sans-serif';
    ctx.fillText(label, W / 2, y);
    ctx.fillStyle = '#1f1a17';
    ctx.font = '500 48px "IBM Plex Mono", monospace';
    ctx.fillText(fit(ctx, value, W - 160), W / 2, y + 62);
  };
  line('NETWORK', ssid, 1080);
  if (password) line('PASSWORD', password, 1210);
  else line('PASSWORD', 'none needed', 1210);

  return c.toDataURL('image/png');
}

function fit(ctx: CanvasRenderingContext2D, s: string, max: number) {
  if (ctx.measureText(s).width <= max) return s;
  let t = s;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}
