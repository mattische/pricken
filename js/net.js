// Krypterade meddelanden mellan spelledaren och övriga via öppna MQTT-tjänster.
// Alla används samtidigt; faller en bort märks det inte. Byt gärna till en egen server här.
const BROKERS = ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt'];

const enc = new TextEncoder(), dec = new TextDecoder();
const str = s => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };

export function packet(type, body) {
  const head = [type];
  let n = body.length;
  do { const b = n & 127; n >>= 7; head.push(n ? b | 128 : b); } while (n);
  const out = new Uint8Array(head.length + body.length);
  out.set(head); out.set(body, head.length);
  return out;
}

// Plockar hela MQTT-paket ur bufferten; returnerar resten som ännu inte är komplett.
export function readPackets(buf, onPacket) {
  for (;;) {
    let len = 0, i = 1, shift = 0, b;
    do {
      if (i >= buf.length) return buf;
      b = buf[i++]; len |= (b & 127) << shift; shift += 7;
    } while (b & 128);
    if (buf.length < i + len) return buf;
    onPacket(buf[0], buf.subarray(i, i + len));
    buf = buf.slice(i + len);
  }
}

function connect(url, subTopic, onPayload, onChange) {
  let ws, buf, lastRx, up = false;
  const set = v => { if (v !== up) { up = v; onChange(); } };
  function open() {
    buf = new Uint8Array(); lastRx = Date.now();
    ws = new WebSocket(url, 'mqtt');
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      const id = 'c' + crypto.getRandomValues(new Uint32Array(2)).join('');
      ws.send(packet(0x10, [...str('MQTT'), 4, 2, 0, 30, ...str(id)]));
    };
    ws.onmessage = e => {
      lastRx = Date.now();
      const more = new Uint8Array(e.data), all = new Uint8Array(buf.length + more.length);
      all.set(buf); all.set(more, buf.length);
      buf = readPackets(all, (head, body) => {
        const type = head >> 4;
        if (type === 2) body[1] === 0 ? ws.send(packet(0x82, [0, 1, ...str(subTopic), 0])) : ws.close();
        if (type === 9) set(true);
        if (type === 3) onPayload(body.slice(2 + (body[0] << 8 | body[1])));
      });
    };
    const mine = ws;
    ws.onclose = () => { if (mine === ws) { set(false); setTimeout(open, 1500); } };
  }
  const check = () => {
    if (Date.now() - lastRx > 25000) { // död anslutning, t.ex. efter att mobilen sovit
      const old = ws; ws = null; old.close(); set(false); open();
    } else if (up) ws.send(packet(0xc0, []));
  };
  open();
  setInterval(check, 10000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  return { get up() { return up; }, publish: (topic, bytes) => up && ws.readyState === 1 && ws.send(packet(0x30, [...str(topic), ...bytes])) };
}

export async function openRoom(code, isHost, onMessage, onStatus) {
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('pricken'), iterations: 100000 }, base, 512);
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const topic = [...new Uint8Array(bits, 32, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
  const [sub, pub] = isHost ? ['/up', '/down'] : ['/down', '/up'];
  const from = crypto.getRandomValues(new Uint32Array(2)).join('');
  const last = {};
  let seq = 0;

  const receive = async bytes => {
    let m;
    try {
      m = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12))));
    } catch { return; } // inte från det här spelet
    // Samma meddelande kommer via båda tjänsterna, ibland i fel ordning: bara det nyaste gäller.
    if (m.s <= last[m.from]) return;
    last[m.from] = m.s;
    onMessage(m.d);
  };
  const links = BROKERS.map(url => connect(url, topic + sub, receive, () => onStatus(links.some(l => l.up))));
  return async d => {
    seq = Math.max(Date.now(), seq + 1);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify({ from, s: seq, d }))));
    const bytes = new Uint8Array([...iv, ...data]);
    for (const l of links) l.publish(topic + pub, bytes);
  };
}
