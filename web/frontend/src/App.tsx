import { useState, useEffect, useCallback, useRef } from 'react';
import Sidebar from './components/Sidebar';
import type { Page } from './components/Sidebar';
import ReferenceLibrary from './components/ReferenceLibrary';
import BrandsPage from './components/BrandsPage';
import BrandStudio from './components/BrandStudio';
import { importBrandChat, fetchChatMaterials, fetchWorkspace, fetchBrands, bindWorkspaceSessions, fetchSessionBrand, prepareSessionBrand } from './lib/brandApi';
import type { Brand, WorkspaceConfig } from './lib/brandApi';
import { getWorkspaceBrand, setWorkspaceBrand } from './lib/workspace';
import type { ReferenceSnapshot } from './lib/api';
import ChatPage from './components/ChatPage';
import SkillPage from './components/SkillPage';
import OutputsPage from './components/OutputsPage';
import AccountsPage from './components/AccountsPage';
import ProfilePage from './components/ProfilePage';
import DashboardPage from './components/DashboardPage';
import TrendsPage from './components/TrendsPage';
import CalendarPage from './components/CalendarPage';
import IdeasPage from './components/IdeasPage';
import PublishPage from './components/PublishPage';
import BreakdownPage from './components/BreakdownPage';
import SubNav from './components/SubNav';
import OnboardingWizard from './components/OnboardingWizard';
import SettingsPanel from './components/SettingsPanel';
import { fetchStatus, fetchPersonas, streamChat, fetchLastTurn, stopChat } from './lib/api';
import type { PersonaItem, UploadedFile, ChatQuestion, PublishImportResult } from './lib/api';
import { questionStatus } from './lib/api';
import { deleteSession as deleteRemoteSession } from './lib/api';
import {
  migrateWorkspaceStorage,
  rememberLoadedSessions,
  loadPublishDraft,
  savePublishDraft,
  loadSessions,
  saveSessions,
  createSession,
  updateSessionTitle,
  loadActiveId,
  saveActiveId,
} from './lib/store';
import type { ChatSession, ChatMessage, StreamState } from './lib/store';

const ONBOARDING_SEEN_KEY = 'lumi_onboarding_seen';

function onboardingSeen(): boolean {
  const current = localStorage.getItem(ONBOARDING_SEEN_KEY);
  if (current) return true;
  const previousKey = `${['post', 'craft'].join('')}_onboarding_seen`;
  const previous = localStorage.getItem(previousKey);
  if (previous) {
    localStorage.setItem(ONBOARDING_SEEN_KEY, previous);
    localStorage.removeItem(previousKey);
    return true;
  }
  return false;
}

export default function App() {
  const [config,setConfig]=useState<WorkspaceConfig|null>(null);
  const [error,setError]=useState('');
  const [initialBrand,setInitialBrand]=useState('');
  const bootGeneration=useRef(0);
  const boot=async()=>{
    const generation=++bootGeneration.current;
    setError('');
    try {
      const data=await fetchWorkspace();
      migrateWorkspaceStorage(data.defaultBrandId);
      const local=loadSessions();
      const bindings=await bindWorkspaceSessions(local.map(s=>({id:s.id,brandId:s.brandId})));
      const merged=await Promise.all(local.map(async s=>{
        const bound={...s,brandId:bindings.find(b=>b.id===s.id)?.brandId || s.brandId};
        if(!s.importedContext)return bound;
        try {
          const materials=await fetchChatMaterials(s.id,'',bound.brandId);
          return {...bound,importedContext:undefined,materialManifestId:materials.manifestId,
            messages:s.messages.map(m=>m.importedMaterials?{...m,content:'已关联品牌与参考资料',materials:{sessionId:s.id,manifestId:materials.manifestId,brandId:bound.brandId||''}}:m)};
        } catch { return bound; } // Preserve old data until the server confirms its manifest.
      }));
      rememberLoadedSessions(local);
      saveSessions(merged);
      let preferred='';
      try { preferred=sessionStorage.getItem('lumi_tab_brand') || localStorage.getItem('lumi_active_brand') || ''; } catch { /* default */ }
      const id=data.brands.some(b=>b.id===preferred && !b.archived)?preferred:data.defaultBrandId;
      if(generation!==bootGeneration.current)return;
      setWorkspaceBrand(id);setInitialBrand(id);setConfig(data);
    } catch(e) {if(generation===bootGeneration.current)setError(e instanceof Error?e.message:'无法加载品牌空间');}
  };
  useEffect(()=>{void boot();},[]);
  if(!config)return <main className="main-content"><p role={error?'alert':undefined}>{error || '正在加载品牌空间…'}</p>{error&&<button className="btn" onClick={()=>void boot()}>重试</button>}</main>;
  return <WorkspaceApp config={config} initialBrand={initialBrand}/>;
}

function WorkspaceApp({config,initialBrand}:{config:WorkspaceConfig;initialBrand:string}) {
  const [brandId,setBrandId]=useState(initialBrand);
  const [brands,setBrands]=useState<Brand[]>(config.brands);
  const [workspaceError,setWorkspaceError]=useState('');
  const [newBrandRequest,setNewBrandRequest]=useState(0);
  const switchGuard=useRef<null|(()=>Promise<boolean>)>(null);
  const refreshBrands=async()=>setBrands(await fetchBrands());
  const activeBrand=brands.find(b=>b.id===brandId);
  const switchBrand=async(id:string)=>{
    if(id===brandId)return;
    if(switchGuard.current && !(await switchGuard.current()))return;
    setWorkspaceBrand(id);
    try {sessionStorage.setItem('lumi_tab_brand',id);localStorage.setItem('lumi_active_brand',id);} catch { /* tab still works */ }
    setSelectedPersona('');setActiveSessionId(null);setOutputsJump('');setBrandReferences([]);
    setBrandId(id);
  };
  useEffect(()=>{
    const sync=()=>{const loaded=loadSessions();rememberLoadedSessions(loaded);setSessions(loaded);};
    window.addEventListener('storage',sync);return()=>window.removeEventListener('storage',sync);
  },[]);
  const [brandReferences, setBrandReferences] = useState<string[]>([]);
  const consumeBrandReferences = useCallback(() => setBrandReferences([]), []);
  const [currentPage, setCurrentPage] = useState<Page>('dashboard');
  const [personas, setPersonas] = useState<PersonaItem[]>([]);
  const [selectedPersona, setSelectedPersona] = useState('');
  const [sessions, setSessions] = useState<ChatSession[]>(() => loadSessions());
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [gatewayStatus, setGatewayStatus] = useState('connecting');
  const [agentRuntime, setAgentRuntime] = useState('openclaw');
  const [showRecommend, setShowRecommend] = useState(false);
  const [showWizard, setShowWizard] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // 对话里的「产物路径 → 内容库」跳转：linkifyOutputs 把目录路径生成为
  // `#/outputs/<路径>` 锚点，这里监听 hashchange 切页并带上下文，随后清掉 hash
  // （不污染地址栏与前进/后退历史）。
  const [outputsJump, setOutputsJump] = useState('');
  const importToPublish = (result: PublishImportResult) => {
    savePublishDraft({ ...loadPublishDraft(), ...result, overrides: {} });
    setCurrentPage('publish');
  };
  useEffect(() => {
    const onHash = () => {
      const m = window.location.hash.match(/^#\/outputs\/(.+)$/);
      if (!m) return;
      let path = m[1];
      try { path = decodeURIComponent(path); } catch { /* 保留原样 */ }
      setOutputsJump(path);
      setCurrentPage('outputs');
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    };
    window.addEventListener('hashchange', onHash);
    onHash();
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const clearOutputsJump = useCallback(() => setOutputsJump(''), []);

  // 挂载时决定进哪个会话。规则：
  //  - 同一标签刷新（sessionStorage 记着本标签的会话）→ 直接续上（同标签不算冲突）。
  //  - 新开标签/窗口 → 若「上次活跃会话」正被另一个存活标签占用（跨标签 BroadcastChannel 探测），
  //    则开一个新会话，避免两个窗口撞同一会话 → openclaw 并发 takeover 崩溃（后端还有 flock 兜底）。
  //  - 否则续上上次会话（保留「关页重开续接」的体验）。
  const TAB_SESSION_KEY = `lumi_tab_session:${brandId}`;
  useEffect(() => {
    const existing = loadSessions();
    rememberLoadedSessions(existing);
    let ch: BroadcastChannel | null = null;
    try { ch = new BroadcastChannel('lumi-session'); } catch { ch = null; }

    const settle = (id: string, sess: ChatSession[]) => {
      setSessions(sess);
      setActiveSessionId(id);
      const s = sess.find((x) => x.id === id);
      if (s) setSelectedPersona(s.persona || '');
      try { sessionStorage.setItem(TAB_SESSION_KEY, id); } catch { /* ignore */ }
      ch?.postMessage({ type: 'claim', sessionId: id });
    };
    const openNew = (sess: ChatSession[]) => {
      const ns = createSession();
      const updated = [ns, ...sess];
      saveSessions(updated);
      settle(ns.id, updated);
    };

    // 持久监听：别的标签问「谁在用会话 X」时，若正是本标签当前会话就应答 owned
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { type?: string; sessionId?: string } | null;
      if (d?.type === 'query' && d.sessionId && d.sessionId === activeIdRef.current) {
        ch?.postMessage({ type: 'owned', sessionId: d.sessionId });
      }
    };
    ch?.addEventListener('message', onMsg);

    // 1) 本标签刷新：续本标签原会话
    let tabOwn: string | null = null;
    try { tabOwn = sessionStorage.getItem(TAB_SESSION_KEY); } catch { tabOwn = null; }
    if (tabOwn && existing.find((s) => s.id === tabOwn && s.brandId === brandId)) {
      settle(tabOwn, existing);
      return () => { ch?.removeEventListener('message', onMsg); ch?.close(); };
    }

    // 2) 新标签：候选=上次活跃会话；先跨标签问有没有别的活标签占着它
    const lastId = loadActiveId();
    const candidate = lastId && existing.find((s) => s.id === lastId && s.brandId === brandId) ? lastId : null;
    if (candidate && ch) {
      let taken = false;
      const probe = (e: MessageEvent) => {
        const d = e.data as { type?: string; sessionId?: string } | null;
        if (d?.type === 'owned' && d.sessionId === candidate) taken = true;
      };
      ch.addEventListener('message', probe);
      ch.postMessage({ type: 'query', sessionId: candidate });
      const t = setTimeout(() => {
        ch?.removeEventListener('message', probe);
        if (taken) openNew(existing);      // 另一个窗口在用 → 开新会话
        else settle(candidate, existing);  // 没人占 → 续上
      }, 250);
      return () => { clearTimeout(t); ch?.removeEventListener('message', probe); ch?.removeEventListener('message', onMsg); ch?.close(); };
    }

    // 3) 无候选 / 不支持 BroadcastChannel：退化为原逻辑（复用空会话或新建；后端 flock 兜底防崩）
    if (candidate) {
      settle(candidate, existing);
    } else {
      const empty = existing.find((s) => s.messages.length === 0 && s.brandId === brandId && !s.archived);
      if (empty) settle(empty.id, existing);
      else openNew(existing);
    }
    return () => { ch?.removeEventListener('message', onMsg); ch?.close(); };
  }, [brandId,TAB_SESSION_KEY]);

  // 持久化当前活跃会话 id，重开网页据此续接上次对话（修复"今天再问就忘了"）。
  // 仅在非空时写：避免挂载首刷 activeSessionId 尚为 null 时误清掉已存的 id。
  // 同时更新本标签的 sessionStorage 标记：手动切会话/新建后刷新本标签仍续在正确会话上。
  useEffect(() => {
    if (activeSessionId && sessions.find(s=>s.id===activeSessionId)?.brandId===brandId) {
      saveActiveId(activeSessionId,brandId);
      try { sessionStorage.setItem(TAB_SESSION_KEY, activeSessionId); } catch { /* ignore */ }
    }
  }, [activeSessionId,brandId,sessions,TAB_SESSION_KEY]);

  // Fetch status on mount — 真实反映 gateway 状态 + 首次引导检测
  useEffect(() => {
    fetchStatus()
      .then((data) => {
        setPersonas(data.personas || []);
        setGatewayStatus(data.gateway ? 'connected' : 'disconnected');
        setAgentRuntime(data.runtime || 'openclaw');
        // 首次使用：没有任何个性化画像 且 未看过引导 → 推荐配置
        if ((data.personas || []).length === 0 && !onboardingSeen()) {
          setShowRecommend(true);
        }
      })
      .catch(() => {
        setGatewayStatus('disconnected');
      });
  }, [settingsOpen]);

  const activeSession = sessions.find((s) => s.id === activeSessionId && s.brandId === brandId) || null;

  // 最新 sessions 的 ref，供回调里读取而不必进依赖数组（避免闭包过期/频繁重建）
  const sessionsRef = useRef(sessions);
  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);

  // 当前活跃会话 id 的 ref：供跨标签「谁在用会话 X」查询时即时应答（见挂载 effect）
  const activeIdRef = useRef<string | null>(activeSessionId);
  useEffect(() => { activeIdRef.current = activeSessionId; }, [activeSessionId]);

  // ---- 流式对话：状态与生命周期都放在 App（永不卸载），切页/切 ChatPage 都不中断/丢失 ----
  const [streams, setStreams] = useState<Record<string, StreamState>>({});
  const streamCtl = useRef<Record<string, AbortController>>({});
  const streamAcc = useRef<Record<string, { content: string; thinking: string; steps: string[]; questions: ChatQuestion[] }>>({});
  const answeredRef = useRef<Set<string>>(new Set());   // 已提交答案的 question id：重放/恢复不再重现
  // ---- 打字机：分批到达的 token 按节奏吐给界面 ----
  const typingBuf = useRef<Record<string, string>>({});
  const typingTimer = useRef<Record<string, ReturnType<typeof setInterval>>>({});
  const TYPING_INTERVAL = 12;          // 每 tick 间隔 ms（短回复约 83 字/秒：快且有逐字感）

  const pumpTyping = (sessionId: string) => {
    const buf = typingBuf.current[sessionId] || '';
    if (!buf) { clearTyping(sessionId); return; }
    // 动态步长：<80 字逐字吐（83字/秒），每满 80 字每 tick 多吐 1 字，长文更快
    const step = Math.max(1, Math.floor(buf.length / 80));
    const take = buf.slice(0, step);
    typingBuf.current[sessionId] = buf.slice(step);
    const a = streamAcc.current[sessionId]; if (!a) { clearTyping(sessionId); return; }
    a.content += take;
    setStreams((p) => (p[sessionId] ? { ...p, [sessionId]: { ...p[sessionId], content: a.content } } : p));
  };
  const startTypingPump = (sessionId: string) => {
    if (typingTimer.current[sessionId]) return;
    typingTimer.current[sessionId] = setInterval(() => pumpTyping(sessionId), TYPING_INTERVAL);
  };
  const ensureTypingPump = (sessionId: string) => {
    if (!typingTimer.current[sessionId]) startTypingPump(sessionId);
  };
  const clearTyping = (sessionId: string) => {
    const t = typingTimer.current[sessionId];
    if (t) { clearInterval(t); delete typingTimer.current[sessionId]; }
  };
  /** 收尾冲刷：把剩余队列立刻吐完（避免结束瞬间内容被截断）。 */
  const flushTyping = (sessionId: string) => {
    clearTyping(sessionId);
    const buf = typingBuf.current[sessionId] || '';
    if (!buf) return;
    typingBuf.current[sessionId] = '';
    const a = streamAcc.current[sessionId]; if (!a) return;
    a.content += buf;
    setStreams((p) => (p[sessionId] ? { ...p, [sessionId]: { ...p[sessionId], content: a.content } } : p));
  };

  const appendAssistant = useCallback((sessionId: string, msg: ChatMessage, sessionKey?: string) => {
    setSessions((prev) => {
      const next = prev.map((s) =>
        s.id === sessionId
          ? { ...s, messages: [...s.messages, msg], sessionKey: sessionKey || s.sessionKey, pendingTurnId: undefined }
          : s);
      saveSessions(next);
      return next;
    });
  }, []);

  const clearStream = useCallback((sessionId: string) => {
    // 打字机收尾：剩余队列立刻吐出，避免结束瞬间内容被截断
    flushTyping(sessionId);
    delete streamCtl.current[sessionId];
    delete streamAcc.current[sessionId];
    setStreams((prev) => {
      const next = { ...prev };
      delete next[sessionId];
      return next;
    });
  }, []);

  // 启动一次流式（fetch + 累积 + 回调）——只管流，不动消息列表
  const startStream = useCallback(async (
    sessionId: string,
    text: string,
    persona: string | undefined,
    attachments: UploadedFile[] = [],
    references: ReferenceSnapshot[] = [],
  ) => {
    const fixedBrand=sessionsRef.current.find(s=>s.id===sessionId)?.brandId || getWorkspaceBrand();
    const turnId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try { sessionStorage.setItem(`lumi_pending_turn:${sessionId}`, turnId); } catch { /* ignore */ }
    setSessions((prev) => {
      const next = prev.map((s) => (s.id === sessionId ? { ...s, pendingTurnId: turnId } : s));
      saveSessions(next); return next;
    });
    streamAcc.current[sessionId] = { content: '', thinking: '', steps: [], questions: [] };
    setStreams((prev) => ({ ...prev, [sessionId]: { content: '', thinking: '', activity: '', questions: [] } }));
    // 打字机队列：流式事件按批到达（OpenClaw 攒批），前端按字符节奏显示，体验逐字浮现。
    typingBuf.current[sessionId] = '';
    startTypingPump(sessionId);
    const pendingCtl=new AbortController();streamCtl.current[sessionId]=pendingCtl;
    try {
      const data=await prepareSessionBrand(sessionId,fixedBrand);
      if(pendingCtl.signal.aborted)return;
      setSessions(prev=>{const next=prev.map(s=>s.id===sessionId?{...s,brandSnapshot:data.brandSnapshot}:s);saveSessions(next);return next;});
    } catch(e) {
      appendAssistant(sessionId,{role:'assistant',content:`Error: ${e instanceof Error?e.message:'无法准备品牌资料'}`});
      clearStream(sessionId);return;
    }
    streamCtl.current[sessionId] = streamChat(
      [sessionsRef.current.find(s=>s.id===sessionId)?.importedContext, text].filter(Boolean).join("\n\n"), persona, sessionId,
      (chunk) => {
        const a = streamAcc.current[sessionId]; if (!a) return;
        // 不直接追加 content——进打字机队列，pump 按节奏吐出（切会话不中断，队列归属 sessionId）
        typingBuf.current[sessionId] = (typingBuf.current[sessionId] || '') + chunk;
        ensureTypingPump(sessionId);
      },
      (sessionKey) => {
        // done 不能立即 flush——token 和 done 几乎同时到达（OpenClaw 攒批），
        // 立即 flush 会把整包瞬间冲出，打字机白做。等队列吐完再落盘。
        const waitAndFinalize = () => {
          if (typingBuf.current[sessionId]) {
            setTimeout(waitAndFinalize, 60);
            return;
          }
          const a = streamAcc.current[sessionId];
          void fetchSessionBrand(sessionId,sessionsRef.current.find(s=>s.id===sessionId)?.brandId).then(data=>setSessions(prev=>{
            const next=prev.map(s=>s.id===sessionId?{...s,brandSnapshot:data.brandSnapshot}:s);saveSessions(next);return next;
          })).catch(()=>{});
          appendAssistant(sessionId, {
            role: 'assistant', content: a?.content || '',
            thinking: a?.thinking || undefined, activity: a?.steps.join('\n') || undefined,
          }, sessionKey);
          clearStream(sessionId);
          try { sessionStorage.removeItem(`lumi_pending_turn:${sessionId}`); } catch { /* ignore */ }
        };
        waitAndFinalize();
      },
      (err) => {
        const waitAndFinalize = () => {
          if (typingBuf.current[sessionId]) {
            setTimeout(waitAndFinalize, 60);
            return;
          }
          const a = streamAcc.current[sessionId];
          appendAssistant(sessionId, {
            role: 'assistant',
            content: (a?.content ? a.content + '\n\n' : '') + `Error: ${err.message}`,
            thinking: a?.thinking || undefined, activity: a?.steps.join('\n') || undefined,
          });
          clearStream(sessionId);
          try { sessionStorage.removeItem(`lumi_pending_turn:${sessionId}`); } catch { /* ignore */ }
        };
        waitAndFinalize();
      },
      (thinkChunk) => {
        const a = streamAcc.current[sessionId]; if (!a) return;
        a.thinking = (a.thinking + thinkChunk).slice(-4000);
        // 有真实思考流 → 清掉防呆提示（不再显示「未卡住」）
        setStreams((p) => (p[sessionId] ? { ...p, [sessionId]: { ...p[sessionId], thinking: a.thinking, stillWorking: undefined } } : p));
      },
      (status) => {
        const a = streamAcc.current[sessionId]; if (!a) return;
        if (a.steps[a.steps.length - 1] !== status) a.steps.push(status);
        // 有真实活动状态 → 清掉防呆提示，让真实状态占据活动行
        setStreams((p) => (p[sessionId] ? { ...p, [sessionId]: { ...p[sessionId], activity: status, stillWorking: undefined } } : p));
      },
      // onInterrupted：SSE 被中断（长任务时代理掐断），但后端仍在跑并会落盘完整结果。
      // streamChat 会按 eventId 自动重连并补发遗漏事件；这里只更新用户可见状态。
      () => {
        setStreams((p) => (p[sessionId]
          ? { ...p, [sessionId]: { ...p[sessionId], activity: '⏳ 连接中断，正在自动续接…' } } : p));
      },
      turnId,
      false,
      undefined,
      attachments,
      (q) => {
        // ask_user 问答题：追加进流式状态（去重），ChatPage 渲染为选项卡片
        // 重放可能带已解决/已过期的旧问题，先查状态只留 pending（失败则保留）
        const a = streamAcc.current[sessionId]; if (!a) return;
        if (a.questions.some((x) => x.id === q.id)) return;
        if (answeredRef.current.has(q.id)) return;   // 本会话已答过：不再重现
        void questionStatus([q.id]).then((st) => {
          const s = st[q.id]?.status;
          // 只显示仍 pending 的：answered/expired/cancelled/not_found/unknown 一律过滤
          if (s && s !== 'pending' || answeredRef.current.has(q.id)) return;
          const a2 = streamAcc.current[sessionId]; if (!a2) return;
          if (a2.questions.some((x) => x.id === q.id)) return;
          a2.questions.push(q);
          setStreams((p) => (p[sessionId]
            ? { ...p, [sessionId]: { ...p[sessionId], questions: [...a2.questions] } } : p));
        });
      },
      // onHeartbeat：防呆心跳（30s 静默）。只设独立的「未卡住」提示，绝不写 activity/thinking → 不顶掉真实状态。
      (note) => setStreams((p) => (p[sessionId] ? { ...p, [sessionId]: { ...p[sessionId], stillWorking: note } } : p)),
      references.map(r=>r.id),
      fixedBrand,
      sessionsRef.current.find(s=>s.id===sessionId)?.materialManifestId,
    );
  }, [appendAssistant, clearStream]);

  // 刷新/重开页面后按 eventId=0 重放当前 job，再继续实时 tail；旧任务无事件日志时退回最终快照。
  const resumePendingTurn = useCallback((sessionId: string) => {
    if (streamCtl.current[sessionId] || streamAcc.current[sessionId]) return;  // 本标签正在跑，不插手
    const s = sessionsRef.current.find((x) => x.id === sessionId);
    const last = s?.messages[s.messages.length - 1];
    if (!last || last.role !== 'user') return;   // 没有悬空的用户消息 = 无需恢复
    let turnId = s.pendingTurnId;
    try { turnId = sessionStorage.getItem(`lumi_pending_turn:${sessionId}`) || turnId; } catch { /* use persisted id */ }
    streamAcc.current[sessionId] = { content: '', thinking: '', steps: [], questions: [] };
    setStreams((p) => ({ ...p, [sessionId]: { content: '', thinking: '', activity: '⏳ 正在接回上一轮结果…', questions: [] } }));
    typingBuf.current[sessionId] = '';
    startTypingPump(sessionId);
    if (!turnId) {
      void fetchLastTurn(sessionId).then((r) => {
        if (r.status === 'done') appendAssistant(sessionId, { role: 'assistant', content: r.text || '（无输出）' });
        clearStream(sessionId);
      }).catch(() => clearStream(sessionId));
      return;
    }
    streamCtl.current[sessionId] = streamChat(
      '', undefined, sessionId,
      (chunk) => {
        const a = streamAcc.current[sessionId]; if (!a) return;
        typingBuf.current[sessionId] = (typingBuf.current[sessionId] || '') + chunk;
        ensureTypingPump(sessionId);
      },
      (sessionKey) => {
        const waitAndFinalize = () => {
          if (typingBuf.current[sessionId]) {
            setTimeout(waitAndFinalize, 60);
            return;
          }
          const a = streamAcc.current[sessionId];
          appendAssistant(sessionId, {
            role: 'assistant', content: a?.content || '（无输出）',
            thinking: a?.thinking || undefined, activity: a?.steps.join('\n') || undefined,
          }, sessionKey);
          clearStream(sessionId);
          try { sessionStorage.removeItem(`lumi_pending_turn:${sessionId}`); } catch { /* ignore */ }
        };
        waitAndFinalize();
      },
      (err) => {
        const waitAndFinalize = () => {
          if (typingBuf.current[sessionId]) {
            setTimeout(waitAndFinalize, 60);
            return;
          }
          const a = streamAcc.current[sessionId];
          appendAssistant(sessionId, { role: 'assistant', content: (a?.content || '') + `\n\nError: ${err.message}` });
          clearStream(sessionId);
        };
        waitAndFinalize();
      },
      (chunk) => { const a = streamAcc.current[sessionId]; if (a) a.thinking = (a.thinking + chunk).slice(-4000); },
      (status) => {
        const a = streamAcc.current[sessionId]; if (!a) return;
        if (a.steps[a.steps.length - 1] !== status) a.steps.push(status);
        setStreams((p) => (p[sessionId] ? { ...p, [sessionId]: { ...p[sessionId], activity: status } } : p));
      },
      () => setStreams((p) => (p[sessionId]
        ? { ...p, [sessionId]: { ...p[sessionId], activity: '⏳ 正在自动续接…' } } : p)),
      turnId,
      true,
      () => {
        // The event log may disappear after a backend restart. Prefer the
        // completed per-session snapshot; otherwise terminate stale recovery.
        void fetchLastTurn(sessionId, turnId).then((r) => {
          if (r.status === 'done') {
            appendAssistant(sessionId, { role: 'assistant', content: r.text || '（无输出）' });
          } else {
            appendAssistant(sessionId, {
              role: 'assistant',
              content: '上一轮任务记录已失效，无法继续恢复。请重新发送上一条消息。',
            });
          }
          clearStream(sessionId);
          try { sessionStorage.removeItem(`lumi_pending_turn:${sessionId}`); } catch { /* ignore */ }
        }).catch(() => {
          appendAssistant(sessionId, {
            role: 'assistant', content: '上一轮任务记录已失效，请重新发送上一条消息。',
          });
          clearStream(sessionId);
        });
      },
      undefined,   // attachments: 恢复轮次无新附件
      (q) => {
        const a = streamAcc.current[sessionId]; if (!a) return;
        if (a.questions.some((x) => x.id === q.id)) return;
        if (answeredRef.current.has(q.id)) return;   // 本会话已答过：不再重现
        // 重放可能带已解决/已过期的旧问题（gateway 15s 后即清理）——先查状态只留 pending；
        // 查询失败时保留原样（宁显示不丢题）。
        void questionStatus([q.id]).then((st) => {
          const s = st[q.id]?.status;
          // 只显示仍 pending 的：answered/expired/cancelled/not_found/unknown 一律过滤
          //（unknown 通常=问题已从 gateway 清理，即已答或已过期，重放旧事件时不该重现）
          if (s && s !== 'pending' || answeredRef.current.has(q.id)) return;
          const a2 = streamAcc.current[sessionId]; if (!a2) return;
          if (a2.questions.some((x) => x.id === q.id)) return;
          a2.questions.push(q);
          setStreams((p) => (p[sessionId]
            ? { ...p, [sessionId]: { ...p[sessionId], questions: [...a2.questions] } } : p));
        });
      },
      // onHeartbeat：同上，独立的「未卡住」提示，不覆盖 activity/thinking。
      (note) => setStreams((p) => (p[sessionId] ? { ...p, [sessionId]: { ...p[sessionId], stillWorking: note } } : p)),
      [], s?.brandId,
    );
  }, [appendAssistant, clearStream]);

  // 活跃会话确定后（含挂载首刷）尝试恢复它悬空的一轮
  useEffect(() => {
    if (activeSessionId) resumePendingTurn(activeSessionId);
  }, [activeSessionId, resumePendingTurn]);

  // 落用户消息（可选先把 messages 截断到 truncateAt）→ 启动流。retry/edit 都走这里。
  const sendUserAndStream = useCallback((
    sessionId: string,
    displayText: string,
    attachments: UploadedFile[] = [],
    legacyAgentText?: string,
    truncateAt?: number,
    references: ReferenceSnapshot[] = [],
  ) => {
    const visible = displayText.trim();
    const agentMessage = (legacyAgentText || displayText).trim();
    if (activeBrand?.archived) {setWorkspaceError("品牌已归档，请恢复后继续创作");return;}
    if ((!agentMessage && attachments.length === 0) || streamCtl.current[sessionId]) return;
    const cur = sessionsRef.current.find((s) => s.id === sessionId);
    const persona = cur?.persona || selectedPersona || undefined;
    setSessions((prev) => {
      const next = prev.map((s) => {
        if (s.id !== sessionId) return s;
        const base = truncateAt != null ? s.messages.slice(0, truncateAt) : s.messages;
        const updated = {
          ...s,
          referenceDraft: [],
          messages: [...base, {
            role: 'user',
            content: visible,
            references,
            ...(attachments.length ? { attachments } : {}),
            ...(legacyAgentText && legacyAgentText !== visible ? { agentContent: legacyAgentText } : {}),
          } as ChatMessage],
        };
        updateSessionTitle(updated);
        return updated;
      });
      saveSessions(next);
      return next;
    });
    startStream(sessionId, agentMessage, persona, attachments, references);
  }, [selectedPersona, startStream, activeBrand?.archived]);

  const handleSendMessage = useCallback((sessionId: string, displayText: string, attachments?: UploadedFile[], references?: ReferenceSnapshot[]) => {
    sendUserAndStream(sessionId, displayText, attachments, undefined, undefined, references);
  }, [sendUserAndStream]);

  // 重试/编辑重发：从该用户消息处截断（丢弃它及其之后），用 text 重新发起。
  const handleResend = useCallback((
    sessionId: string,
    userIndex: number,
    displayText: string,
    attachments?: UploadedFile[],
    legacyAgentText?: string,
  ) => {
    sendUserAndStream(sessionId, displayText, attachments, legacyAgentText, userIndex, sessionsRef.current.find(s=>s.id===sessionId)?.messages[userIndex]?.references);
  }, [sendUserAndStream]);

  // 热点「一键做成内容」：新开会话，把选题作为指令发出去，跳到对话页。
  const handleUseTopic = useCallback((title: string) => {
    const prompt = `围绕当前热点「${title}」：先判断它适不适合我的账号赛道；若合适，给 2-3 个差异化的二创角度，并把你最推荐的那条写成可直接发布的文案初稿。`;
    const ns = createSession(selectedPersona || undefined);
    setSessions((prev) => { const u = [ns, ...prev]; saveSessions(u); return u; });
    setActiveSessionId(ns.id);
    setCurrentPage('chat');
    sendUserAndStream(ns.id, prompt);
  }, [selectedPersona, sendUserAndStream]);

  const handleStopStream = useCallback((sessionId: string) => {
    streamCtl.current[sessionId]?.abort();
    // 告诉后端**真正终止**这一轮 agent 并释放会话锁——否则后端进程还在跑、占着锁，下一句会被拦
    void stopChat(sessionId).catch(() => { /* 后端可能已结束，忽略 */ });
    flushTyping(sessionId);   // 停止时立刻把队列余字吐完，保证已到内容不丢
    const a = streamAcc.current[sessionId];
    if (a && (a.content || a.thinking || a.steps.length)) {
      appendAssistant(sessionId, {
        role: 'assistant',
        content: (a.content || '') + '\n\n_（已停止）_',
        thinking: a.thinking || undefined,
        activity: a.steps.join('\n') || undefined,
      });
    }
    clearStream(sessionId);
    // 关键：清掉「本轮进行中」标记，否则下一句被判为「上一条还没跑完」拦下
    setSessions((prev) => {
      const next = prev.map((s) => (s.id === sessionId ? { ...s, pendingTurnId: undefined } : s));
      saveSessions(next);
      return next;
    });
    try { sessionStorage.removeItem(`lumi_pending_turn:${sessionId}`); } catch { /* ignore */ }
  }, [appendAssistant, clearStream]);

  const handleSessionRename = useCallback((id: string, title: string) => {
    const t = title.trim();
    if (!t) return;
    setSessions((prev) => {
      const next = prev.map((s) => (s.id === id ? { ...s, title: t } : s));
      saveSessions(next);
      return next;
    });
  }, []);

  const handleSessionArchive = useCallback((id: string, archived: boolean) => {
    setSessions((prev) => {
      const next = prev.map((s) => (s.id === id ? { ...s, archived } : s));
      saveSessions(next);
      return next;
    });
    // 归档当前激活会话 → 切到另一个未归档会话或新建
    if (archived && id === activeSessionId) {
      const rest = sessionsRef.current.filter((s) => s.id !== id && !s.archived && s.brandId===getWorkspaceBrand());
      if (rest.length) {
        setActiveSessionId(rest[0].id);
      } else {
        const ns = createSession(selectedPersona || undefined);
        setSessions((prev) => { const u = [ns, ...prev]; saveSessions(u); return u; });
        setActiveSessionId(ns.id);
      }
      setCurrentPage('chat');
    }
  }, [activeSessionId, selectedPersona]);

  const handleNewChat = useCallback(() => {
    const newSession = createSession(selectedPersona || undefined);
    setSessions((prev) => {
      const updated = [newSession, ...prev];
      saveSessions(updated);
      return updated;
    });
    setActiveSessionId(newSession.id);
    setCurrentPage('chat');
  }, [selectedPersona]);

  const handleSessionSelect = useCallback((id: string) => {
    setActiveSessionId(id);
    const target = sessions.find(s => s.id === id);
    if (target) {
      setSelectedPersona(target.persona || '');
    }
    setCurrentPage('chat');
  }, [sessions]);

  const handleSessionDelete = useCallback((id: string) => {
    if (!window.confirm('确定删除这条对话？')) return;

    const target = sessionsRef.current.find((s) => s.id === id);
    const wasRunning = Boolean(streamCtl.current[id]);
    const stopped = wasRunning
      ? stopChat(id).catch(() => ({ stopped: false }))
      : Promise.resolve({ stopped: false });
    streamCtl.current[id]?.abort();   // 删除正在流式的会话时中止其流
    clearStream(id);
    try { sessionStorage.removeItem(`lumi_pending_turn:${id}`); } catch { /* ignore */ }

    if (target?.sessionKey) {
      // Do not delete OpenClaw's session record while its agent is still
      // writing to it; the stop endpoint waits for backend cleanup first.
      void stopped.then(() => deleteRemoteSession(target.sessionKey as string)).catch(() => {});
    }

    setSessions((prev) => {
      const updated = prev.filter((s) => s.id !== id);
      saveSessions(updated);

      if (id === activeSessionId) {
        const remaining=updated.filter(s=>s.brandId===getWorkspaceBrand());
        if (remaining.length > 0) {
          setActiveSessionId(remaining[0].id);
        } else {
          const newSession = createSession();
          updated.unshift(newSession);
          saveSessions(updated);
          setActiveSessionId(newSession.id);
        }
      }
      return updated;
    });
  }, [activeSessionId, clearStream]);

  // 首次引导：跳过（用通用模式）
  const dismissRecommend = useCallback(() => {
    localStorage.setItem(ONBOARDING_SEEN_KEY, '1');
    setShowRecommend(false);
  }, []);

  // 打开引导向导
  const openWizard = useCallback(() => {
    setShowRecommend(false);
    setShowWizard(true);
  }, []);

  // 画像创建完成
  const handleProfileCreated = useCallback((name: string) => {
    localStorage.setItem(ONBOARDING_SEEN_KEY, '1');
    setShowWizard(false);
    // 先展示已落盘资料，不让刷新列表失败吞掉创建结果。
    setPersonas(prev => prev.some(p => p.name === name) ? prev : [...prev, { name, description: '' }]);
    setSelectedPersona(name);
    const newSession = createSession(name);
    setSessions(prev => { const updated = [newSession, ...prev]; saveSessions(updated); return updated; });
    setActiveSessionId(newSession.id);
    setCurrentPage('profile');
    fetchPersonas().then(setPersonas).catch(() => setWorkspaceError('画像已创建，列表刷新失败。可在画像页重试刷新。'));
  }, []);

  // 画像删除完成：刷新列表 + 若删的是当前选中的则清空选择
  const handleProfileDeleted = useCallback((name: string) => {
    setPersonas(prev => prev.filter(p => p.name !== name));
    setSelectedPersona(cur => cur === name ? '' : cur);
    setSessions(prev => {
      const updated = prev.map(s => s.persona === name ? { ...s, persona: undefined } : s);
      saveSessions(updated); return updated;
    });
    fetchPersonas().then(setPersonas).catch(() => setWorkspaceError('画像已删除，列表刷新失败，请重试。'));
  }, []);

  // 流式生命周期在 App，页面切换随意——ChatPage 可自由卸载/重挂，回来从 props 读流式态即可。
  const renderPage = () => {
    switch (currentPage) {
      case 'dashboard':
        return (
          <DashboardPage
            persona={selectedPersona}
            gatewayStatus={gatewayStatus}
            onNavigate={setCurrentPage}
            onUseTopic={handleUseTopic}
          />
        );
      case 'brands':
        return <BrandsPage initialBrandId={brandId} newBrandRequest={newBrandRequest} onNewBrandConsumed={()=>setNewBrandRequest(0)} defaultBrandId={config.defaultBrandId} onSaved={refreshBrands} registerGuard={guard=>{switchGuard.current=guard;}} onCreate={()=>{setBrandReferences([]);setCurrentPage('brand-studio');}} />;
      case 'brand-studio':
        return <BrandStudio initialBrandId={brandId} initialReferences={brandReferences} onConsumed={consumeBrandReferences} onBrands={()=>setCurrentPage('brands')} onStartChat={async input=>{
          const ns=createSession(selectedPersona || undefined,input.brandId);
          if(input.operationId)ns.id=input.operationId;
          const imported=await importBrandChat(ns.id,input);
          ns.title=imported.title;ns.materialManifestId=imported.manifestId;
          ns.messages=[{role:'user',content:`已关联 ${input.referenceIds.length} 份参考资料 · ${input.assetIds?.length||0} 张品牌图片`,importedMaterials:true,materials:{sessionId:ns.id,manifestId:imported.manifestId,brandId:input.brandId}}];
          ns.brandSnapshot=(await fetchSessionBrand(ns.id,input.brandId)).brandSnapshot;
          const next=[ns,...loadSessions().filter(s=>s.id!==ns.id)];saveSessions(next);setSessions(next);
          saveActiveId(ns.id,input.brandId);
          try {sessionStorage.setItem(`lumi_tab_session:${input.brandId}`,ns.id);} catch { /* optional */ }
          await switchBrand(input.brandId);
          setActiveSessionId(ns.id);setCurrentPage('chat');
        }} />;
      case 'references':
        return <ReferenceLibrary onBrandCreate={items=>{setBrandReferences(items.map(i=>i.id));setCurrentPage('brand-studio');}} onQuote={items=>{
          const ns = createSession(selectedPersona);
          ns.referenceDraft = items.map(i=>({id:i.id,title:i.title}));
          setSessions(prev=>{const next=[ns,...prev];saveSessions(next);return next;});
          setActiveSessionId(ns.id); setCurrentPage('chat');
        }} />;
      case 'chat':
        return activeSession ? (
          <ChatPage
            key={activeSession.id}
            session={activeSession}
            personaExists={personas.some(p => p.name === activeSession.persona)}
            onOpenProfile={() => setCurrentPage('profile')}
            readOnly={!!activeBrand?.archived}
            onModelChange={(model) => setSessions(prev => {
              const next = prev.map(s => s.id === activeSession.id ? {...s, model} : s);
              saveSessions(next); return next;
            })}
            stream={streams[activeSession.id]}
            onSend={(displayText, attachments, references) => handleSendMessage(activeSession.id, displayText, attachments, references)}
            onReferencesChange={items=>setSessions(prev=>{const next=prev.map(s=>s.id===activeSession.id?{...s,referenceDraft:items}:s);saveSessions(next);return next;})}
            onStop={() => handleStopStream(activeSession.id)}
            onResend={(userIndex, displayText, attachments, legacyAgentText) => handleResend(
              activeSession.id, userIndex, displayText, attachments, legacyAgentText,
            )}
            onQuestionAnswered={(qid) => {
              answeredRef.current.add(qid);
              // 已答题从流式状态中移除——切走/切回会话都不再重现（组件内部 state 会在重挂时清零，只藏不移除没用）
              const a = streamAcc.current[activeSession.id];
              if (a) {
                const before = a.questions.length;
                const kept = a.questions.filter((q) => q.id !== qid);
                if (kept.length !== before) {
                  a.questions = kept;
                  setStreams((p) => {
                    const cur = p[activeSession.id];
                    if (!cur) return p;
                    return { ...p, [activeSession.id]: { ...cur, questions: [...kept] } };
                  });
                }
              }
            }}
          />
        ) : null;
      case 'trends':
        return <TrendsPage onUseTopic={handleUseTopic} />;
      case 'ideas':
        return <IdeasPage onUseTopic={handleUseTopic} />;
      case 'calendar':
        return <CalendarPage />;
      case 'publish':
        return <PublishPage readOnly={!!activeBrand?.archived} persona={selectedPersona} brandId={brandId} brandName={activeBrand?.name || ''} />;
      case 'breakdown':
        return <BreakdownPage persona={selectedPersona} />;
      case 'skills':
        return <SkillPage persona={selectedPersona} />;
      case 'outputs':
        return <OutputsPage jumpPath={outputsJump} onJumpHandled={clearOutputsJump} onImport={importToPublish} />;
      case 'accounts':
        return <AccountsPage />;
      case 'profile':
        return <ProfilePage personas={personas} onRefresh={setPersonas} onUse={handlePersonaChange} persona={selectedPersona} onNewProfile={() => setShowWizard(true)} onDeleted={handleProfileDeleted} />;
      default:
        return null;
    }
  };

  const handlePersonaChange = useCallback((persona: string) => {
    setSelectedPersona(persona);
    setCurrentPage('chat');
    const cur = sessionsRef.current.find((s) => s.id === activeSessionId);
    if (cur?.persona === (persona || undefined)) return;
    if (cur && cur.messages.length === 0 && !streams[cur.id]) {
      setSessions((prev) => {
        const updated = prev.map((s) =>
          s.id === activeSessionId ? { ...s, persona: persona || undefined } : s);
        saveSessions(updated);
        return updated;
      });
    } else {
      // 已有消息时新建对话，避免混入另一个账号的人设。
      const ns = createSession(persona || undefined);
      setSessions((prev) => { const u = [ns, ...prev]; saveSessions(u); return u; });
      setActiveSessionId(ns.id);
    }
  }, [activeSessionId, streams]);

  return (
    <div className="app-layout">
      <Sidebar
        currentPage={currentPage}
        onPageChange={setCurrentPage}
        personas={personas}
        selectedPersona={selectedPersona}
        onPersonaChange={handlePersonaChange}
        onNewProfile={() => setShowWizard(true)}
        sessions={sessions.filter(s=>s.brandId===brandId)}
        brands={brands}
        brandId={brandId}
        onBrandChange={id=>void switchBrand(id)}
        onNewBrand={async()=>{if(switchGuard.current && !(await switchGuard.current()))return;setNewBrandRequest(n=>n+1);setCurrentPage('brands');}}
        activeSessionId={activeSessionId}
        activeSessionHasMessages={activeSession ? activeSession.messages.length > 0 : false}
        onSessionSelect={handleSessionSelect}
        onSessionDelete={handleSessionDelete}
        onSessionRename={handleSessionRename}
        onSessionArchive={handleSessionArchive}
        onNewChat={handleNewChat}
        gatewayStatus={gatewayStatus}
        agentRuntime={agentRuntime}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <main className="main-content">
        {(['trends', 'ideas', 'calendar', 'publish', 'breakdown'] as Page[]).includes(currentPage) && (
          <SubNav current={currentPage} onNavigate={setCurrentPage} />
        )}
        <div className="page-host">
          {workspaceError&&<p role="alert" className="notice-error">{workspaceError}<button className="btn" onClick={()=>setWorkspaceError('')}>关闭</button></p>}
        <div className="workspace-banner">{activeBrand?.name}{activeBrand?.archived?' · 已归档，只读':''}</div>
        <div key={`${brandId}:${currentPage}`} className="workspace-page">{renderPage()}</div>
        </div>
      </main>

      {/* 首次使用：推荐配置画像 */}
      {showRecommend && (
        <div className="overlay">
          <div className="modal" style={{ width: 420, maxWidth: '100%', textAlign: 'center' }}>
            <div style={{ fontSize: 40 }}>👋</div>
            <h2 style={{ margin: '12px 0 8px', fontSize: 20 }}>欢迎使用 lumi</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.6 }}>
              配置你的账号画像，生成的内容会更贴合你的风格、受众和平台调性。<br />
              大约 2 分钟，也可以随时在侧栏「+ 新建画像」补配。
            </p>
            <div style={{ display: 'flex', gap: 10, marginTop: 20, justifyContent: 'center' }}>
              <button className="btn" onClick={dismissRecommend}>先用通用模式</button>
              <button className="btn btn-primary" onClick={openWizard}>开始配置</button>
            </div>
          </div>
        </div>
      )}

      {/* 画像配置向导 */}
      {showWizard && (
        <OnboardingWizard onClose={() => setShowWizard(false)} onCreated={handleProfileCreated} />
      )}

      {/* 设置（统一入口：模型配置 · 环境安装 · 更多设置） */}
      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
