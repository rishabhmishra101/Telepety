import { addCandidate, listenToAnswer, listenToCandidates, listenToOffer, writeAnswer, writeOffer } from '../firebase/client.js';

const fallbackIceServers = [{ urls: ['stun:stun.l.google.com:19302'] }];

async function getIceServers() {
  const appName = import.meta.env.VITE_METERED_APP;
  const apiKey = import.meta.env.VITE_METERED_TURN_API_KEY;

  if (appName && apiKey) {
    try {
      const response = await fetch(`https://${encodeURIComponent(appName)}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`);
      if (!response.ok) throw new Error(`TURN configuration request failed (${response.status})`);
      const servers = await response.json();
      if (Array.isArray(servers) && servers.length) return [...fallbackIceServers, ...servers];
    } catch (error) {
      console.warn('Could not load TURN servers; using STUN only.', error);
    }
  }

  // Keep the direct STUN route available if the optional TURN service is not configured.
  if (import.meta.env.VITE_TURN_URLS && import.meta.env.VITE_TURN_USERNAME && import.meta.env.VITE_TURN_CREDENTIAL) {
    return [...fallbackIceServers, {
      urls: import.meta.env.VITE_TURN_URLS.split(',').map((url) => url.trim()),
      username: import.meta.env.VITE_TURN_USERNAME,
      credential: import.meta.env.VITE_TURN_CREDENTIAL,
    }];
  }
  return fallbackIceServers;
}

export class CallSession {
  constructor(callId, side, onRemoteStream, onState, onControl) {
    this.callId = callId;
    this.side = side;
    this.onRemoteStream = onRemoteStream;
    this.onState = onState;
    this.onControl = onControl;
    this.pc = null;
    this.localStream = null;
    this.stops = [];
    this.remoteCandidateQueue = [];
    this.remoteDescriptionReady = false;
    this.lastControl = null;
  }

  async start() {
    this.localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: this.side === 'callee' ? 'user' : 'user' } });
    this.pc = new RTCPeerConnection({ iceServers: await getIceServers() });
    this.localStream.getTracks().forEach((track) => this.pc.addTrack(track, this.localStream));
    this.pc.ontrack = (event) => this.onRemoteStream(event.streams[0]);
    this.pc.onconnectionstatechange = () => this.onState(this.pc.connectionState);
    this.pc.onicecandidate = (event) => {
      if (event.candidate) addCandidate(this.callId, this.side, event.candidate.toJSON()).catch((error) => this.onState(`signaling error: ${error.message}`));
    };
    const remoteSide = this.side === 'caller' ? 'callee' : 'caller';
    this.stops.push(listenToCandidates(this.callId, remoteSide, (candidate) => this.acceptCandidate(candidate)));
    if (this.side === 'caller') {
      this.controlChannel = this.pc.createDataChannel('telepety-controls', { ordered: true });
      this.stops.push(listenToAnswer(this.callId, (answer) => this.applyRemote(answer)));
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      await writeOffer(this.callId, { type: offer.type, sdp: offer.sdp });
    } else {
      this.pc.ondatachannel = (event) => {
        event.channel.onmessage = (message) => {
          try { const value = JSON.parse(message.data); if (value.sentAt !== this.lastControl) { this.lastControl = value.sentAt; this.onControl(value); } } catch { /* ignore malformed control */ }
        };
      };
      this.stops.push(listenToOffer(this.callId, async (offer) => {
        if (!offer || this.pc.remoteDescription) return;
        await this.pc.setRemoteDescription(offer);
        this.remoteDescriptionReady = true;
        await this.flushCandidateQueue();
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        await writeAnswer(this.callId, { type: answer.type, sdp: answer.sdp });
      }));
    }
  }

  async applyRemote(description) {
    if (!description || this.pc.remoteDescription) return;
    await this.pc.setRemoteDescription(description);
    this.remoteDescriptionReady = true;
    await this.flushCandidateQueue();
  }

  async acceptCandidate(candidate) {
    if (!candidate || !this.pc) return;
    if (!this.remoteDescriptionReady) { this.remoteCandidateQueue.push(candidate); return; }
    try { await this.pc.addIceCandidate(candidate); } catch (error) { this.onState(`network candidate error: ${error.message}`); }
  }

  async flushCandidateQueue() {
    for (const candidate of this.remoteCandidateQueue.splice(0)) await this.acceptCandidate(candidate);
  }

  stop() {
    this.stops.forEach((stop) => stop?.());
    this.localStream?.getTracks().forEach((track) => track.stop());
    this.pc?.close();
  }
}
