import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import { ArrowLeft, Check, ChevronDown, Clapperboard, Copy, Film, Link2, LoaderCircle, LockKeyhole, Maximize, Pause, Play, Plus, ShieldCheck, Upload, Users, Volume2, VolumeX, X } from 'lucide-react';
import './style.css';

const API = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:3001' : '');
const SOCKET = import.meta.env.VITE_SOCKET_URL ?? API;
const speeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const formatTime = (s) => { if (!Number.isFinite(s)) return '0:00'; const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = Math.floor(s % 60); return h ? `${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}` : `${m}:${String(sec).padStart(2,'0')}`; };
const mimeFor = (file) => ({ mp4:'video/mp4', m4v:'video/mp4', webm:'video/webm', ogv:'video/ogg', mov:'video/quicktime', mkv:'video/x-matroska', avi:'video/x-msvideo', mpeg:'video/mpeg', mpg:'video/mpeg', '3gp':'video/3gpp' }[file.name.split('.').pop()?.toLowerCase()] || file.type || '');
const supportedByBrowser = (file) => { const mime = mimeFor(file); const v = document.createElement('video'); return Boolean(mime && (v.canPlayType(mime) === 'probably' || v.canPlayType(mime) === 'maybe')); };

function App() {
  const [route, setRoute] = useState(() => window.location.pathname);
  const [name, setName] = useState(''); const [password, setPassword] = useState(''); const [roomId, setRoomId] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => { const onPop = () => setRoute(window.location.pathname); window.addEventListener('popstate', onPop); return () => window.removeEventListener('popstate', onPop); }, []);
  const navigate = (path) => { window.history.pushState({}, '', path); setRoute(path); setError(''); };
  const enterRoom = (data) => { sessionStorage.setItem(`mwp:${data.roomId}`, JSON.stringify(data)); navigate(`/room/${data.roomId}`); };
  const request = async (path, body) => { const res = await fetch(`${API}${path}`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) }); const data = await res.json(); if (!res.ok) throw new Error(data.error || 'Something went wrong.'); return data; };
  const createRoom = async () => { setError(''); setBusy(true); try { if (!name.trim()) throw new Error('Enter your name first.'); if (password.length < 4) throw new Error('Room password must be at least 4 characters.'); enterRoom({ ...(await request('/api/rooms', { name, password })), password }); } catch(e) { setError(e.message); } finally { setBusy(false); } };
  const joinRoom = async (e) => { e.preventDefault(); setError(''); setBusy(true); try { if (!name.trim()) throw new Error('Enter your name first.'); enterRoom({ ...(await request('/api/rooms/join', { name, password, roomId })), password }); } catch(e) { setError(e.message); } finally { setBusy(false); } };
  const match = route.match(/^\/room\/([A-Z0-9]+)$/i);
  if (match) return <Room key={match[1]} roomId={match[1].toUpperCase()} onLeave={() => navigate('/')} />;
  return <main className="landing"><nav className="topbar"><a className="brand" href="/" onClick={e=>{e.preventDefault();navigate('/')}}><span className="brand-mark"><Clapperboard size={18}/></span>mwp<span className="brand-light">duo</span></a><span className="top-note">A little closer, wherever you are.</span></nav><section className="hero"><div className="eyebrow"><span className="eyebrow-dot"/> PRIVATE WATCH ROOMS</div><h1>Good films are<br/><span>better together.</span></h1><p className="hero-copy">Your own private room to watch in sync.<br/>Bring the video. Bring your people.</p><div className="room-card"><div className="card-head"><div><h2>Start watching</h2><p>Create a room or join someone already watching.</p></div><div className="card-icon"><Film size={21}/></div></div><label className="field-label" htmlFor="display-name">YOUR NAME</label><input id="display-name" className="field" placeholder="How should we call you?" maxLength={32} value={name} onChange={e=>setName(e.target.value)}/><label className="field-label" htmlFor="room-password">ROOM PASSWORD</label><div className="input-wrap"><LockKeyhole size={16}/><input id="room-password" className="field with-icon" placeholder="At least 4 characters" type="password" value={password} onChange={e=>setPassword(e.target.value)} onKeyDown={e=>e.key==='Enter'&&createRoom()}/></div><button className="primary-btn" onClick={createRoom} disabled={busy}>{busy?<LoaderCircle className="spin" size={17}/>:<Plus size={17}/>} Create a room</button><div className="or"><span/>or join a room<span/></div><form onSubmit={joinRoom}><label className="field-label" htmlFor="room-id">ROOM ID</label><input id="room-id" className="field" placeholder="e.g. K8D2QF" maxLength={6} value={roomId} onChange={e=>setRoomId(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,''))}/><button className="secondary-btn" disabled={busy||roomId.length!==6}>Join room <ArrowLeft size={16} className="join-arrow"/></button></form>{error&&<p className="form-error">{error}</p>}</div><div className="privacy-note"><ShieldCheck size={15}/> Private by design <span>·</span> Videos stay on your device</div></section><footer className="landing-footer"><span>LUMI</span><span>Made for movie nights, near and far.</span></footer></main>;
}

function Room({ roomId, onLeave }) {
  const stored = useMemo(() => { try { return JSON.parse(sessionStorage.getItem(`mwp:${roomId}`) || 'null'); } catch { return null; } }, [roomId]);
  const [identity] = useState(stored);
  const [room, setRoom] = useState(null); const [connected, setConnected] = useState(false); const [socketError, setSocketError] = useState('');
  const [file, setFile] = useState(null); const [videoUrl, setVideoUrl] = useState(''); const [duration, setDuration] = useState(0); const [videoReady, setVideoReady] = useState(false);
  const [currentTime, setCurrentTime] = useState(0); const [playing, setPlaying] = useState(false); const [speed, setSpeed] = useState(1); const [volume, setVolume] = useState(1); const [muted, setMuted] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true); const [dragging, setDragging] = useState(false); const [converting, setConverting] = useState(false); const [convertMessage, setConvertMessage] = useState(''); const [copied, setCopied] = useState(false); const [showSpeed, setShowSpeed] = useState(false);
  const videoRef = useRef(null); const applyPlaybackRef = useRef(null); const socketRef = useRef(null); const seqRef = useRef(0); const applyingRef = useRef(false); const hideTimer = useRef(null); const localUrlRef = useRef(''); const lastRevisionRef = useRef(-1); const speedResetRef = useRef(null);
  const member = room?.participants?.find(p=>p.id===identity?.memberId); const isHost = room ? Boolean(member?.isHost) : Boolean(identity?.isHost); const canControl = isHost || Boolean(room?.sharedControls);
  const readyCount = room?.participants?.filter(p=>p.ready).length || 0; const participantCount = room?.participants?.length || 0;

  useEffect(() => { if (!identity?.token) { setSocketError('Your room session was not found. Return home and join with the room password.'); return; }
    const socket = io(SOCKET, { transports:['websocket','polling'], reconnection:true, reconnectionAttempts:Infinity, reconnectionDelay:700, reconnectionDelayMax:5000 }); socketRef.current = socket;
    socket.on('connect',()=>{ setConnected(true); setSocketError(''); socket.emit('room:authenticate',{roomId,memberId:identity.memberId,token:identity.token}); });
    socket.on('disconnect',()=>setConnected(false)); socket.on('connect_error',()=>setSocketError('Connection interrupted. Trying to reconnect…'));
    socket.on('room:state',data=>{ setRoom(data); if(data.playback) applyPlaybackRef.current?.(data.playback); });
    socket.on('room:update',data=>setRoom(data));
    socket.on('playback:update',data=>{ if(data.revision < lastRevisionRef.current) return; lastRevisionRef.current=data.revision; applyPlaybackRef.current?.(data); });
    socket.on('room:error',e=>setSocketError(e.message)); socket.on('room:closed',e=>setSocketError(e.message));
    return ()=>{ socket.disconnect(); socketRef.current=null; if(localUrlRef.current) URL.revokeObjectURL(localUrlRef.current); clearTimeout(hideTimer.current); clearTimeout(speedResetRef.current); };
  },[roomId,identity]);

  const applyPlayback = useCallback((state) => {
    const video = videoRef.current; setPlaying(state.isPlaying); setSpeed(state.speed); if (!video || !videoReady) return;
    const elapsed = state.isPlaying ? Math.max(0,(Date.now()-(state.updatedAt || state.issuedAt || Date.now()))/1000)*state.speed : 0;
    const target = Math.max(0,state.position + elapsed); const drift = target-video.currentTime;
    applyingRef.current = true;
    if (Math.abs(drift) > 0.8) { try { video.currentTime=target; } catch {} video.playbackRate=state.speed; }
    else if (Math.abs(drift) > 0.12 && state.isPlaying) { video.playbackRate=state.speed * (drift>0?1.04:0.96); clearTimeout(speedResetRef.current); speedResetRef.current=setTimeout(()=>{ if(videoRef.current) videoRef.current.playbackRate=state.speed; },1300); }
    else video.playbackRate=state.speed;
    if (state.isPlaying) video.play().catch(()=>{}); else video.pause();
    setTimeout(()=>{ applyingRef.current=false; },180);
  },[videoReady]);
  applyPlaybackRef.current = applyPlayback;

  useEffect(()=>{ const socket=socketRef.current; if(socket?.connected && videoReady) socket.emit('video:ready',{ready:true,fileName:file?.name || 'Converted video'}); },[videoReady,file]);
  useEffect(()=>{ if(!connected) return; const heartbeat=setInterval(()=>socketRef.current?.emit('room:heartbeat'),20000); return ()=>clearInterval(heartbeat); },[connected]);
  useEffect(()=>{ if(!videoReady || !socketRef.current?.connected) return; const t=setInterval(()=>socketRef.current?.emit('playback:sync-request'),5000); return ()=>clearInterval(t); },[videoReady,connected]);
  useEffect(()=>{ if(!videoReady || !room?.playback || !videoRef.current) return; const state=room.playback; const expected=state.position+(state.isPlaying?Math.max(0,(Date.now()-state.updatedAt)/1000)*state.speed:0); const drift=expected-videoRef.current.currentTime; if(Math.abs(drift)>1.25) applyPlayback(state); },[room?.playback?.revision,videoReady,applyPlayback]);

  const sendCommand = (action,value) => { if(!canControl) { setSocketError('Playback controls are currently host-only.'); return; } socketRef.current?.emit('playback:command',{action,value,seq:++seqRef.current}); };
  const togglePlay = () => { const v=videoRef.current; if(!v || !videoReady) return; sendCommand(v.paused?'play':'pause'); };
  const seek = (value) => { setCurrentTime(value); if(videoRef.current && canControl) sendCommand('seek',value); };
  const changeSpeed = (value) => { setSpeed(value); if(videoRef.current) videoRef.current.playbackRate=value; sendCommand('speed',value); setShowSpeed(false); };
  const onMetadata = () => { const v=videoRef.current; if(!v) return; setDuration(v.duration || 0); setVideoReady(true); setCurrentTime(v.currentTime || 0); if(socketRef.current?.connected) socketRef.current.emit('video:ready',{ready:true,fileName:file?.name || 'Converted video'}); socketRef.current?.emit('playback:sync-request'); };
  const loadFile = async (selected) => { if(!selected) return; setConvertMessage(''); setSocketError('');
    if(!selected.type.startsWith('video/') && !/\.(mp4|webm|mkv|mov|avi|m4v|ogv|mpeg|mpg|3gp)$/i.test(selected.name)){setSocketError('Please choose a video file.');return;}
    if(localUrlRef.current) URL.revokeObjectURL(localUrlRef.current);
    setFile(selected); setVideoReady(false); setDuration(0); setCurrentTime(0); setVideoUrl(''); setConvertMessage('Checking video compatibility…');
    let candidate=selected;
    if(!supportedByBrowser(selected)){
      setConverting(true); setConvertMessage('This container may not play in your browser. Preparing a local compatibility conversion…');
      try {
        const { FFmpeg } = await import('@ffmpeg/ffmpeg'); const { toBlobURL } = await import('@ffmpeg/util');
        const ffmpeg = new FFmpeg();
        const base='https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd';
        await ffmpeg.load({coreURL:await toBlobURL(`${base}/ffmpeg-core.js`,'text/javascript'),wasmURL:await toBlobURL(`${base}/ffmpeg-core.wasm`,'application/wasm')});
        const ext=selected.name.split('.').pop().toLowerCase(); const input=`input.${ext}`; await ffmpeg.writeFile(input,new Uint8Array(await selected.arrayBuffer()));
        await ffmpeg.exec(['-i',input,'-c:v','libx264','-preset','ultrafast','-c:a','aac','-movflags','+faststart','output.mp4']);
        const output=await ffmpeg.readFile('output.mp4'); candidate=new File([output.buffer],selected.name.replace(/\.[^.]+$/,'.mp4'),{type:'video/mp4'});
        setConvertMessage('Converted locally in your browser. Your video was not uploaded.');
      } catch(e) { setConverting(false); setConvertMessage('This format could not be converted in your browser. Try an MP4 (H.264/AAC) or WebM file. Some codecs and very large files may exceed browser memory limits.'); setFile(null); if(socketRef.current?.connected) socketRef.current.emit('video:ready',{ready:false}); return; }
      finally { setConverting(false); }
    } else setConvertMessage('');
    const url=URL.createObjectURL(candidate); localUrlRef.current=url; setVideoUrl(url); setVideoReady(false);
  };
  const copyDetails = async () => { const text=`Join my LUMI room\nRoom ID: ${roomId}\nPassword: ${identity.password || 'Ask the host'}`; try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(()=>setCopied(false),1800); } catch { setCopied(false); } };
  const setShared = (e) => socketRef.current?.emit('controls:shared',{enabled:e.target.checked});
  const onActivity = () => { setControlsVisible(true); clearTimeout(hideTimer.current); hideTimer.current=setTimeout(()=>setControlsVisible(false),2800); };
  const toggleFullscreen = () => { const el=document.querySelector('.player-shell'); if(!document.fullscreenElement) el?.requestFullscreen?.(); else document.exitFullscreen?.(); };
  const setLocalVolume = (n) => { setVolume(n); if(videoRef.current) videoRef.current.volume=n; if(n>0){setMuted(false); if(videoRef.current) videoRef.current.muted=false;} };
  const toggleMute = () => { setMuted(v=>!v); if(videoRef.current) videoRef.current.muted=!videoRef.current.muted; };

  if(!identity) return <main className="missing-session"><div className="brand"><span className="brand-mark"><Clapperboard size={18}/></span>mwp<span className="brand-light">duo</span></div><h2>Room session not found</h2><p>Go back and join this room with its password.</p><button className="primary-btn" onClick={onLeave}>Back to home</button></main>;
  return <main className="room-page"><header className="room-topbar"><button className="back-btn" onClick={onLeave}><ArrowLeft size={17}/><span>Leave room</span></button><a className="brand" href="/" onClick={e=>e.preventDefault()}><span className="brand-mark"><Clapperboard size={17}/></span>mwp<span className="brand-light">duo</span></a><div className="room-top-right"><span className={`connection ${connected?'online':''}`}><i/>{connected?'Connected':'Reconnecting'}</span><button className="copy-btn" onClick={copyDetails}>{copied?<Check size={15}/>:<Copy size={15}/>} {copied?'Copied':'Room details'}</button></div></header>
    <section className="room-content"><div className="room-heading"><div><div className="room-kicker">YOUR PRIVATE ROOM</div><h1>Movie night <span className="room-id">/ {roomId}</span></h1></div><div className="people-pill"><Users size={15}/><span>{participantCount}</span><span className="people-label">{participantCount===1?'person':'people'}</span></div></div>
      <div className="player-shell" onMouseMove={onActivity} onMouseEnter={onActivity} onTouchStart={onActivity}>
        {videoUrl ? <video ref={videoRef} src={videoUrl} playsInline preload="metadata" onLoadedMetadata={onMetadata} onTimeUpdate={()=>{if(videoRef.current&&!applyingRef.current)setCurrentTime(videoRef.current.currentTime)}} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onError={()=>{setVideoReady(false);socketRef.current?.emit('video:ready',{ready:false});setSocketError('This browser could not decode the selected video. Try an MP4 using H.264/AAC, WebM, or the local compatibility conversion.');}} onClick={togglePlay} /> : <div className="empty-player" onDragOver={e=>{e.preventDefault();setDragging(true)}} onDragLeave={()=>setDragging(false)} onDrop={e=>{e.preventDefault();setDragging(false);loadFile(e.dataTransfer.files?.[0])}}><div className={`upload-symbol ${dragging?'dragging':''}`}><Upload size={25}/></div><h2>{dragging?'Drop your video here':'Bring your own video'}</h2><p>Choose the same video file as everyone else in the room.</p><label className="upload-btn"><Upload size={16}/> Choose a video<input type="file" accept="video/*,.mkv,.avi,.mov,.m4v,.3gp" onChange={e=>loadFile(e.target.files?.[0])}/></label><span className="local-note"><LockKeyhole size={13}/> Your video stays on this device</span></div>}
        {videoUrl&&<div className={`player-overlay ${controlsVisible?'visible':'hidden'}`}><div className="player-topline"><span className="playing-label"><span className="live-dot"/>{playing?'WATCHING TOGETHER':'READY TO WATCH'}</span><button className="icon-control" title="Fullscreen" onClick={toggleFullscreen}><Maximize size={18}/></button></div><div className="player-controls"><div className="timeline-wrap"><input aria-label="Seek" type="range" min="0" max={duration||1} step="0.1" value={Math.min(currentTime,duration||0)} disabled={!canControl} onChange={e=>seek(Number(e.target.value))} style={{'--progress':`${duration?currentTime/duration*100:0}%`}}/><div className="time-row"><span>{formatTime(currentTime)}</span><span>{formatTime(duration)}</span></div></div><div className="control-row"><div className="control-left"><button className="play-control" onClick={togglePlay} disabled={!canControl}>{playing?<Pause size={21} fill="currentColor"/>:<Play size={21} fill="currentColor"/>}</button><span className="control-hint">{canControl?'Playback synced':'Host controls playback'}</span></div><div className="control-right"><div className="volume-control"><button className="icon-control" onClick={toggleMute}>{muted||volume===0?<VolumeX size={19}/>:<Volume2 size={19}/>}</button><input aria-label="Volume" type="range" min="0" max="1" step="0.05" value={muted?0:volume} onChange={e=>setLocalVolume(Number(e.target.value))}/></div><div className="speed-wrap"><button className="speed-btn" onClick={()=>setShowSpeed(v=>!v)} disabled={!canControl}>{speed}x <ChevronDown size={13}/></button>{showSpeed&&<div className="speed-menu">{speeds.map(s=><button key={s} className={s===speed?'selected':''} onClick={()=>changeSpeed(s)}>{s}x</button>)}</div>}</div><button className="icon-control" onClick={toggleFullscreen}><Maximize size={18}/></button></div></div></div></div>}
      </div>
      <div className="video-meta"><div className="file-meta"><div className="file-icon"><Film size={16}/></div><div><strong>{file?.name || 'No video selected'}</strong><span>{file?`${duration?formatTime(duration):'Loading duration…'} · Local file`: 'Upload a video to get started'}</span></div></div><label className="change-video">{file?'Change video':'Upload video'}<input type="file" accept="video/*,.mkv,.avi,.mov,.m4v,.3gp" onChange={e=>loadFile(e.target.files?.[0])}/></label></div>
      {convertMessage&&<div className="compat-note">{converting&&<LoaderCircle size={14} className="spin"/>}{convertMessage}</div>}
      <div className="below-grid"><section className="status-card"><div className="section-title"><div><h3>Room status</h3><p>Everyone gets in sync when their video is ready.</p></div><span className={`status-chip ${readyCount===participantCount&&participantCount?'good':''}`}><i/>{readyCount}/{participantCount} ready</span></div><div className="participant-list">{room?.participants?.map(p=><div className="participant" key={p.id}><div className="avatar">{p.name.slice(0,1).toUpperCase()}</div><div className="participant-name">{p.name}{p.isHost&&<span className="host-tag">HOST</span>}</div><div className={`ready-state ${p.ready?'is-ready':''}`}>{p.ready?<><Check size={13}/> Ready</>:<><span className="waiting-dot"/> Waiting for video</>}</div></div>)}</div></section><section className="settings-card"><div className="section-title"><div><h3>Room controls</h3><p>Choose who can control the movie.</p></div><div className="lock-badge"><LockKeyhole size={15}/></div></div><div className="permission-row"><div><strong>Shared controls</strong><span>{room?.sharedControls?'Everyone can play, pause and seek':'Only the host can control playback'}</span></div><label className={`switch ${!isHost?'disabled':''}`}><input type="checkbox" checked={Boolean(room?.sharedControls)} disabled={!isHost} onChange={setShared}/><span/></label></div>{!isHost&&<p className="host-only-note">Only the host can change this setting.</p>}</section></div>
      {socketError&&<div className="room-alert"><span>{socketError}</span><button onClick={()=>setSocketError('')}><X size={15}/></button></div>}
      <p className="room-footnote"><LockKeyhole size={13}/> Videos are played locally on each device. LUMI never receives or stores your video files.</p>
    </section></main>;
}

createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);
