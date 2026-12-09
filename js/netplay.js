// GSNES P2P Online Multiplayer (WebRTC DataChannel + Video Stream — Zero Server!)
// Host streams gameplay canvas & receives Player 2 input masks in real time.

const RTC_CFG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

function waitIceGathering(pc) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') { resolve(); return; }
    const timer = setTimeout(resolve, 4000);
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === 'complete') { clearTimeout(timer); resolve(); }
    };
  });
}

function encodeSdp(desc) {
  return btoa(unescape(encodeURIComponent(JSON.stringify(desc))));
}

function decodeSdp(code) {
  return JSON.parse(decodeURIComponent(escape(atob((code || '').trim()))));
}

export class NetplaySession {
  constructor({ onStatus, onRemoteInput, onRemoteStream }) {
    this.pc = null;
    this.dc = null;
    this.role = null; // 'host' | 'guest'
    this.onStatus = onStatus;
    this.onRemoteInput = onRemoteInput;
    this.onRemoteStream = onRemoteStream;
  }

  close() {
    try { this.dc?.close(); } catch (_) {}
    try { this.pc?.close(); } catch (_) {}
    this.dc = null;
    this.pc = null;
    this.role = null;
    this.onStatus?.('Desconectado');
  }

  async createHostOffer(canvas) {
    this.close();
    this.role = 'host';
    this.pc = new RTCPeerConnection(RTC_CFG);
    this.dc = this.pc.createDataChannel('gsnes-p2', { ordered: false, maxRetransmits: 0 });
    this.bindChannel(this.dc);

    if (canvas?.captureStream) {
      const stream = canvas.captureStream(60);
      stream.getTracks().forEach((t) => this.pc.addTrack(t, stream));
    }

    this.pc.onconnectionstatechange = () => {
      this.onStatus?.(`Host: ${this.pc?.connectionState || 'fechado'}`);
    };

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await waitIceGathering(this.pc);
    this.onStatus?.('Sala criada! Envie o código ao Jogador 2 e cole a resposta dele.');
    return encodeSdp(this.pc.localDescription);
  }

  async acceptGuestAnswer(answerCode) {
    if (!this.pc) throw new Error('Crie uma sala primeiro.');
    const desc = decodeSdp(answerCode);
    await this.pc.setRemoteDescription(new RTCSessionDescription(desc));
    this.onStatus?.('Conectando ao Jogador 2...');
  }

  async joinHostOffer(offerCode) {
    this.close();
    this.role = 'guest';
    this.pc = new RTCPeerConnection(RTC_CFG);
    this.pc.ondatachannel = (ev) => {
      this.dc = ev.channel;
      this.bindChannel(this.dc);
    };
    this.pc.ontrack = (ev) => {
      if (ev.streams && ev.streams[0]) this.onRemoteStream?.(ev.streams[0]);
    };
    this.pc.onconnectionstatechange = () => {
      this.onStatus?.(`Jogador 2: ${this.pc?.connectionState || 'fechado'}`);
    };

    const desc = decodeSdp(offerCode);
    await this.pc.setRemoteDescription(new RTCSessionDescription(desc));
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await waitIceGathering(this.pc);
    this.onStatus?.('Código de resposta gerado! Envie de volta ao Host.');
    return encodeSdp(this.pc.localDescription);
  }

  bindChannel(dc) {
    dc.onopen = () => this.onStatus?.('✅ Conectado Online (P2P Ativo)!');
    dc.onclose = () => this.onStatus?.('Conexão P2P encerrada.');
    dc.onmessage = (ev) => {
      const mask = parseInt(ev.data, 10);
      if (!Number.isNaN(mask)) this.onRemoteInput?.(mask);
    };
  }

  sendInputMask(mask) {
    if (this.dc && this.dc.readyState === 'open') {
      try { this.dc.send(String(mask)); } catch (_) {}
    }
  }
}
