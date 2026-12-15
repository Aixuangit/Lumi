import { PandaSticker } from './PandaDecor';
import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { ReferencePicker } from './ReferenceLibrary';
import { snapshotReferences } from '../lib/api';
import type { ReferenceSnapshot } from '../lib/api';
import MessageBubble from './MessageBubble';
import QuestionCards from './QuestionCards';
import BrushEntry from './BrushEntry';
import BrandAssetPicker from './BrandAssetPicker';
import type { ChatSession, ChatMessage, StreamState } from '../lib/store';
import { uploadFiles, adoptOversize, fetchChatModels, selectChatModel } from '../lib/api';
import type { UploadedFile } from '../lib/api';
import { IconArrowUp, IconStop, IconPlus, IconFile } from './icons';

interface ChatPageProps {
  readOnly?: boolean;
  personaExists: boolean;
  onOpenProfile: () => void;
  session: ChatSession;
  stream?: StreamState;          // 进行中的流式态（来自 App，切页也不丢）
  onSend: (displayText: string, attachments?: UploadedFile[], references?: ReferenceSnapshot[]) => void;
  onReferencesChange: (items: {id:string;title:string}[]) => void;
  onStop: () => void;
  onModelChange: (model: string) => void;
  onResend: (
    userIndex: number,
    displayText: string,
    attachments?: UploadedFile[],
    legacyAgentText?: string,
  ) => void; // 重试：仅对最后一轮
  onQuestionAnswered?: (questionId: string) => void;   // 某道问答题提交成功（App 记录答过，重放不再出现）
}

// 空态推荐（贴合 lumi 社媒创作场景）
const SUGGESTIONS = [
  { icon: '🔥', title: '蹭个热点', prompt: '看看现在微博和抖音有什么热搜，挑几个适合我做二创的选题' },
  { icon: '✍️', title: '写小红书文案', prompt: '帮我写一条小红书种草文案，主题先问我' },
  { icon: '🎴', title: '做金句卡片', prompt: '把一句走心的话做成一张适合发朋友圈的金句卡片' },
  { icon: '🎬', title: '口播脚本', prompt: '帮我写一条 60 秒的口播短视频脚本，主题先问我' },
];

function greeting(): string {
  const h = new Date().getHours();
  const g = h < 6 ? '夜深了' : h < 12 ? '上午好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
  return `${g}，想创作点什么？`;
}

export default function ChatPage({readOnly=false, personaExists, onOpenProfile, session, stream, onSend, onStop, onResend, onQuestionAnswered, onModelChange, onReferencesChange }: ChatPageProps) {
  const [referencePicker, setReferencePicker] = useState(false);
  const [brandAssetPicker, setBrandAssetPicker] = useState(false);
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [referenceError, setReferenceError] = useState('');
  const [input, setInput] = useState('');
  const [models, setModels] = useState<{id: string; label: string}[]>([]);
  const [defaultModel, setDefaultModel] = useState('');
  const [modelLoading, setModelLoading] = useState(true);
  const [modelChanging, setModelChanging] = useState(false);
  const [modelError, setModelError] = useState('');
  useEffect(() => {
    let cancelled = false;
    fetchChatModels(session.id).then(data => {
      if (!cancelled) {setModels(data.models); setDefaultModel(data.defaultModel);}
    }).catch(() => {if (!cancelled) setModelError('模型列表加载失败，请刷新重试');})
      .finally(() => {if (!cancelled) setModelLoading(false);});
    return () => {cancelled = true;};
  }, [session.id]);
  const changeModel = async (model: string) => {
    setModelChanging(true); setModelError('');
    try { await selectChatModel(session.id, model); onModelChange(model); }
    catch (error) {setModelError(error instanceof Error ? error.message : '模型切换失败');}
    finally {setModelChanging(false);}
  };

  const [attachments, setAttachments] = useState<UploadedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [maxMb, setMaxMb] = useState(50);
  const messagesRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const followBottomRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);

  const isStreaming = !!stream;
  const isEmpty = session.messages.length === 0 && !isStreaming;

  useEffect(() => {
    fetch('/api/upload/limits').then((r) => r.json())
      .then((d) => { if (d?.max_mb) setMaxMb(d.max_mb); }).catch(() => {});
  }, []);

  const doUpload = async (fs: FileList | File[]) => {
    const arr = Array.from(fs);
    if (!arr.length) return;
    const cap = maxMb * 1024 * 1024;
    const big = arr.filter((f) => f.size > cap);
    const small = arr.filter((f) => f.size <= cap);

    if (big.length) {
      // 超限：不走上传通道，复制进收件箱后作为普通附件（界面零新增元素）
      setUploading(true);
      try {
        const saved = await adoptOversize(big, session.id);
        setAttachments((a) => [...a, ...saved]);
      } catch (err) {
        alert((err as Error).message || '超限文件处理失败');
      } finally {
        setUploading(false);
      }
    }
    if (!small.length) return;
    setUploading(true);
    try {
      const saved = await uploadFiles(small, session.id);
      setAttachments((a) => [...a, ...saved]);
    } catch (err) {
      alert((err as Error).message || '上传失败');
    } finally {
      setUploading(false);
    }
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault(); setDragOver(false);
    if (e.dataTransfer.files?.length) doUpload(e.dataTransfer.files);
  };
  const onPaste = (e: React.ClipboardEvent) => {
    if (e.clipboardData.files?.length) { e.preventDefault(); doUpload(e.clipboardData.files); }
  };
  const removeAttachment = (path: string) => setAttachments((a) => a.filter((x) => x.path !== path));

  const followBottom = () => {
    const el = messagesRef.current;
    if (el && followBottomRef.current) el.scrollTop = el.scrollHeight;
  };

  // Only follow new output while the reader is at the bottom. Avoid smooth
  // scrolling: successive stream updates would keep restarting the animation.
  useLayoutEffect(() => {
    followBottom();
  }, [session.messages, stream?.content, stream?.thinking, stream?.activity, stream?.stillWorking, stream?.questions, isEmpty]);

  useLayoutEffect(() => {
    const thread = threadRef.current;
    const el = messagesRef.current;
    if (!thread || !el) return;
    // Images, expanded details and viewport changes can resize the thread
    // independently of the stream props.
    const observer = new ResizeObserver(() => {
      if (followBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(thread);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isEmpty]);

  useEffect(() => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = Math.min(el.scrollHeight, 180) + 'px';
    }
  }, [input]);

  const handleSend = async (text = input) => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || isStreaming || uploading || modelChanging || snapshotBusy) return;
    setSnapshotBusy(true); setReferenceError('');
    try {
      const references = session.referenceDraft?.length ? await snapshotReferences(session.id, session.referenceDraft.map(r=>r.id)) : [];
      followBottomRef.current = true;
      onSend(trimmed, attachments, references);
      setInput(''); setAttachments([]);
    } catch(e) {setReferenceError(e instanceof Error ? e.message : '引用资料失败');}
    finally {setSnapshotBusy(false);}
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 输入法确认候选词/英文的回车交给输入法处理，不能触发发送。
    // 部分浏览器先触发 compositionend，此时仍需用 229 识别输入法按键。
    if (isComposingRef.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const inputBox = (hero: boolean) => readOnly ? <p className="workspace-banner">品牌已归档，请恢复后继续创作。</p> : (
    <div className={`composer ${hero ? 'composer-hero' : ''} ${dragOver ? 'composer-drag' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { e.preventDefault(); setDragOver(false); }}
      onDrop={onDrop}>
      {!!session.referenceDraft?.length && <div className="composer-attachments">{session.referenceDraft.map(r=><span className="attach-chip" key={r.id}>📚 {r.title}<button aria-label="移除引用" onClick={()=>onReferencesChange(session.referenceDraft!.filter(x=>x.id!==r.id))}>×</button></span>)}</div>}
      {referenceError && <p role="alert">{referenceError}</p>}
      {brandAssetPicker && <BrandAssetPicker brandId={session.brandId} sessionId={session.id} onBusyChange={setUploading} onClose={()=>setBrandAssetPicker(false)} onPick={files=>{setAttachments(items=>[...items,...files]);setBrandAssetPicker(false);}}/>}
      {referencePicker && <ReferencePicker onClose={()=>setReferencePicker(false)} onPick={items=>{onReferencesChange(items.map(i=>({id:i.id,title:i.title})));setReferencePicker(false);}} />}
      {attachments.length > 0 && (
        <div className="composer-attachments">
          {attachments.map((a) => (
            <span key={a.path} className="attach-chip" title={a.path}>
              <IconFile size={12} /> <span className="attach-name">{a.name}</span>
              <button className="attach-x" onClick={() => removeAttachment(a.path)} title="移除">×</button>
            </span>
          ))}
        </div>
      )}
      <div className="composer-top">
        <BrushEntry onPick={(t) => { setInput(t); requestAnimationFrame(() => textareaRef.current?.focus()); }} />
        <textarea
          ref={textareaRef}
          className="chat-input"
          placeholder={dragOver ? '松手上传素材…' : hero ? '把你的想法告诉我，选题 / 文案 / 卡片 / 视频 / 发布都行…（可拖入图片/文档当素材）' : '发消息…（Enter 发送，Shift+Enter 换行，可拖入/粘贴素材）'}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onCompositionStart={() => { isComposingRef.current = true; }}
          onCompositionEnd={() => { isComposingRef.current = false; }}
          onBlur={() => { isComposingRef.current = false; }}
          onKeyDown={handleKeyDown}
          onPaste={onPaste}
          rows={1}
          autoFocus={hero}
        />
      </div>
      <input ref={fileInputRef} type="file" multiple hidden
        onChange={(e) => { if (e.target.files) doUpload(e.target.files); e.target.value = ''; }} />
      {modelError && <p className="chat-model-error" role="alert">{modelError}</p>}
      <div className="composer-bar">
        <button className="composer-attach-btn" disabled={isStreaming || uploading || snapshotBusy} onClick={()=>setBrandAssetPicker(true)}>产品库</button>
        <button className="composer-attach-btn" disabled={isStreaming || snapshotBusy} onClick={()=>setReferencePicker(true)}>📚 文案资料库</button>
        <label className="chat-model-picker" title="选择当前对话使用的模型">
          <select aria-label="选择模型" value={session.model || defaultModel}
            disabled={isStreaming || modelChanging || modelLoading || !models.length}
            onChange={e => void changeModel(e.target.value)}>
            {!models.length && <option value="">{modelLoading ? '加载模型…' : '暂无可用模型'}</option>}
            {session.model && !models.some(m => m.id === session.model) && <option value={session.model} disabled>原模型不可用，请重新选择</option>}
            {models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          {modelChanging && <span>切换中…</span>}
        </label>
        <button className="composer-attach-btn" onClick={() => fileInputRef.current?.click()}
          disabled={isStreaming || uploading} title={`添加素材（图片/文档）；超过 ${maxMb}MB 的大文件将自动存为本地素材（不走上传）`}>
          <IconPlus size={15} /> {uploading ? '上传中…' : '素材'}
        </button>
        <span className="composer-hint">{isStreaming ? '生成中…' : 'Enter 发送 · Shift+Enter 换行'}</span>
        {isStreaming ? (
          <button className="send-btn" onClick={onStop} title="停止生成"><IconStop size={15} /></button>
        ) : (
          <button className="send-btn" onClick={() => void handleSend()} disabled={(!input.trim() && !attachments.length) || uploading || modelChanging} title="发送"><IconArrowUp size={17} /></button>
        )}
      </div>
    </div>
  );

  const personaBanner = <div className="chat-persona-banner">
    <span>{session.persona && personaExists
      ? `本轮将使用画像「${session.persona}」：定位、风格、受众、平台与红线`
      : session.persona ? `画像「${session.persona}」已缺失，请重新选择` : '通用模式 · 尚未选择账号画像'}</span>
    <button className="btn btn-sm" onClick={onOpenProfile}>{session.persona && personaExists ? '查看画像' : '选择画像'}</button>
  </div>;

  // ---- 空态：居中欢迎页 ----
  if (isEmpty) {
    return (
      <div className="chat-page">
      {personaBanner}
      {session.brandSnapshot&&<p className="workspace-banner" data-testid="brand-snapshot">品牌事实：{session.brandSnapshot.name} · 资料版本 {session.brandSnapshot.version}</p>}
        <div className="chat-hero">
          <div className="chat-hero-brand">
            <PandaSticker large />
            <span>lumi</span>
          </div>
          <h1 className="chat-hero-title">{greeting()}</h1>
          <p className="chat-hero-sub">从选题到发布，一站式帮你把想法做成能发的内容。</p>
          {inputBox(true)}
          <div className="suggestions">
            {SUGGESTIONS.map((s) => (
              <button key={s.title} className="card card-hover suggestion-card"
                onClick={() => { if (!isStreaming && !modelChanging) void handleSend(s.prompt); }}>
                <span className="suggestion-icon">{s.icon}</span>
                <span className="suggestion-body">
                  <span className="suggestion-title">{s.title}</span>
                  <span className="suggestion-text">{s.prompt}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ---- 对话态 ----
  const displayMessages: ChatMessage[] = [...session.messages];
  if (isStreaming) displayMessages.push({ role: 'assistant', content: stream!.content || '' });

  return (
    <div className="chat-page">
      {personaBanner}
      {session.brandSnapshot&&<p className="workspace-banner" data-testid="brand-snapshot">品牌事实：{session.brandSnapshot.name} · 资料版本 {session.brandSnapshot.version}</p>}
      <div className="chat-messages" ref={messagesRef} onScroll={(e) => {
        const el = e.currentTarget;
        followBottomRef.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 32;
      }}>
        <div className="chat-thread" ref={threadRef}>
          {displayMessages.map((msg, i) => {
            const isLast = i === displayMessages.length - 1;
            const live = isStreaming && isLast && msg.role === 'assistant';
            const isFinal = !live && i < session.messages.length;
            let actions;
            if (isFinal) {
              const copy = () => navigator.clipboard?.writeText(msg.content);
              // 只允许对「最后一轮」重试，契合 OpenClaw append-only 模型（不改写历史）；已移除编辑
              const isLastFinal = i === session.messages.length - 1;
              if (msg.role === 'user') {
                actions = {
                  onCopy: copy,
                  onRetry: isLastFinal && !msg.importedMaterials
                    ? () => onResend(i, msg.content, msg.attachments, msg.agentContent)
                    : undefined,
                  canModify: !isStreaming,
                };
              } else {
                const pi = i - 1;
                const prevUser = pi >= 0 && session.messages[pi]?.role === 'user' ? session.messages[pi] : null;
                actions = {
                  onCopy: copy,
                  onRetry: (isLastFinal && prevUser)
                    ? () => onResend(pi, prevUser.content, prevUser.attachments, prevUser.agentContent)
                    : undefined,
                  canModify: !isStreaming,
                };
              }
            }
            return (
              <MessageBubble
                key={`${i}-${msg.role}`}
                message={msg}
                isStreaming={live}
                thinking={live ? stream!.thinking : ''}
                activity={live ? stream!.activity : ''}
                stillWorking={live ? stream!.stillWorking : ''}
                actions={actions}
              />
            );
          })}
          {isStreaming && (stream!.questions?.length ?? 0) > 0 && (
            <QuestionCards questions={stream!.questions || []} onDone={(qid) => onQuestionAnswered?.(qid)} />
          )}
        </div>
      </div>

      <div className="chat-input-area">
        <div className="chat-input-inner">{inputBox(false)}</div>
      </div>
    </div>
  );
}
