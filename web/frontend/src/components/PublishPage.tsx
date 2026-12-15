import PageTitle from './PandaDecor';
import PublishImportDialog from './PublishImportDialog';
import MediaLightbox from './MediaLightbox';
import { useState, useRef, useEffect } from 'react';
import {
  createSchedule, executeSkill, runAgent, streamChat,
  accountWhoami, fetchAccounts, createXhsQr, publishNow, publishStatus, submitPublishSms, fetchOutputs, mediaUrl,
} from '../lib/api';
import type { AccountItem, OutputFile, XhsQrTask, PublishImportResult } from '../lib/api';
import { loadPublishDraft, savePublishDraft } from '../lib/store';
import { renderMarkdown } from '../lib/sanitize';
import { IconPublish, IconCopy, IconCheck, IconCalendar, IconSkills, IconEdit, IconStop, IconTrash } from './icons';

interface PublishPageProps {
  persona: string;
  brandId: string;
  brandName: string;
  readOnly?:boolean;
}

// 平台列表须与后端 LOGIN_RUNNERS 对齐（有登录/发布链路的才列）
const PLATFORMS: { key: string; label: string; titleLimit?: number; bodyLimit: number; hint: string }[] = [
  { key: 'xiaohongshu', label: '小红书', titleLimit: 20, bodyLimit: 1000, hint: '标题≤20，正文≤1000，重情绪+话题标签' },
  { key: 'douyin', label: '抖音', titleLimit: 55, bodyLimit: 55, hint: '文案≤55，前几字是钩子' },
  { key: 'kuaishou', label: '快手', titleLimit: 30, bodyLimit: 1000, hint: '视频或图片(图文)，标题≤30，需附媒体' },
  { key: 'weixin-channels', label: '视频号', bodyLimit: 1000, hint: '需附视频，短描述+话题标签，微信扫码登录' },
  { key: 'zhihu', label: '知乎', bodyLimit: 5000, hint: '长文/回答，讲清逻辑' },
  { key: 'bilibili', label: 'B站', titleLimit: 80, bodyLimit: 2000, hint: '需附视频，标题≤80、简介≤2000，默认投「知识」分区' },
  { key: 'wechat-oa', label: '公众号', titleLimit: 64, bodyLimit: 20000, hint: '图文文章，正文用 Markdown，首图作封面，发到草稿箱；需先在账号页「登录公众号后台」扫码' },
];
const LABEL2KEY = Object.fromEntries(PLATFORMS.map((p) => [p.label, p.key]));

// 能一键发布的平台（有后端 publisher）
const PUBLISHABLE = new Set(['xiaohongshu', 'douyin', 'kuaishou', 'weixin-channels', 'zhihu', 'bilibili', 'wechat-oa']);
// 必须附带媒体的平台（无媒体发不了）——公众号需要一张封面图，也计入
const MEDIA_REQUIRED = new Set(['xiaohongshu', 'douyin', 'kuaishou', 'weixin-channels', 'bilibili', 'wechat-oa']);
// 只能发视频的平台（抖音/视频号/B站：图文不走此链路，必须视频）
const VIDEO_ONLY = new Set(['douyin', 'weixin-channels', 'bilibili']);
const VIDEO_RE = /\.(mp4|mov|webm|mkv|avi|m4v|flv|ts)$/i;

function parseSections(text: string): Record<string, string> {
  const parts = text.split(/^\s*={2,}\s*(.+?)\s*={2,}\s*$/m);
  const map: Record<string, string> = {};
  for (let i = 1; i < parts.length; i += 2) map[parts[i].trim()] = (parts[i + 1] || '').trim();
  return map;
}

type PubState = { status: 'publishing' | 'ok' | 'fail'; msg: string };

export default function PublishPage({ persona, brandId, brandName, readOnly=false }: PublishPageProps) {
  const draft0 = loadPublishDraft(brandId);
  const [title, setTitle] = useState(draft0.title);
  const [body, setBody] = useState(draft0.body);
  const [platforms, setPlatforms] = useState<string[]>(draft0.platforms);
  const [overrides, setOverrides] = useState<Record<string, string>>(draft0.overrides);
  const [tags, setTags] = useState(draft0.tags || '');
  const [editing, setEditing] = useState<string | null>(null);
  const [copied, setCopied] = useState('');
  const [toast, setToast] = useState('');
  const [adapting, setAdapting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState('');
  const adaptCtl = useRef<AbortController | null>(null);

  // 发布相关
  const [actualAccounts,setActualAccounts]=useState<Record<string,string>>({});
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [mediaFiles, setMediaFiles] = useState<OutputFile[]>([]);
  const [selectedMedia, setSelectedMedia] = useState<string[]>(draft0.media || []);
  const [source, setSource] = useState(draft0.source);
  const [importOpen, setImportOpen] = useState(false);
  const [mediaProject, setMediaProject] = useState(draft0.source?.projectPath || '');
  const [projectNames, setProjectNames] = useState<Record<string,string>>({});
  const [lightbox, setLightbox] = useState<{files:OutputFile[]; index:number; title:string} | null>(null);
  const applyImport = (result: PublishImportResult) => {
    adaptCtl.current?.abort();
    setTitle(result.title); setBody(result.body); setTags(result.tags); setSelectedMedia(result.media);
    setSource(result.source); setMediaProject(result.source.projectPath); setOverrides({});
    setEditing(null); setCheckResult(''); setPub({}); setQrTask(null); setQrOpen(false); setImportOpen(false);
  };
  const [showPicker, setShowPicker] = useState(false);
  const [pub, setPub] = useState<Record<string, PubState>>({});
  const [publishing, setPublishing] = useState(false);
  // 发布时的短信验证窗口（抖音风控条件触发；没触发就不弹）
  const [pubSms, setPubSms] = useState<{ platform: string; name: string; state: string; message: string } | null>(null);
  const [pubSmsCode, setPubSmsCode] = useState('');
  const [pubSmsBusy, setPubSmsBusy] = useState(false);

  const [qrOpen, setQrOpen] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrError, setQrError] = useState('');
  const [qrTask, setQrTask] = useState<XhsQrTask | null>(null);
  const [qrAddress, setQrAddress] = useState(0);
  const [qrSnapshot, setQrSnapshot] = useState('');
  const [qrNow, setQrNow] = useState(Date.now());
  const qrPayload = { title, body: overrides.xiaohongshu ?? body, media: selectedMedia, tags };
  const qrCurrent = JSON.stringify(qrPayload);
  const qrStale = !!qrTask && qrSnapshot !== qrCurrent;
  const qrExpired = !!qrTask && qrNow >= qrTask.expiresAt * 1000;
  useEffect(() => {
    if (!qrOpen) return;
    const timer = window.setInterval(() => setQrNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [qrOpen]);
  const generateQr = async () => {
    setQrOpen(true); setQrBusy(true); setQrError(''); setQrTask(null);
    const snapshot = JSON.stringify(qrPayload);
    try {
      const task = await createXhsQr(qrPayload);
      setQrTask(task); setQrAddress(0); setQrSnapshot(snapshot); setQrNow(Date.now());
    } catch (e) {
      setQrError(e instanceof Error ? e.message : '生成失败，请重试');
    } finally { setQrBusy(false); }
  };

  // 草稿持久化：任何改动即写 localStorage，切页/刷新回来都在
  useEffect(() => {
    if(readOnly)return;
    try {savePublishDraft({ title, body, platforms, overrides, tags, media: selectedMedia, source },brandId);} catch {setToast('草稿未保存：浏览器存储空间不足，请复制内容后重试');}
  }, [title, body, platforms, overrides, tags, selectedMedia, source,readOnly,brandId]);

  useEffect(() => () => adaptCtl.current?.abort(), []);   // 离开页面中止流

  // 登录态 + 可选媒体列表
  useEffect(() => {
    fetchAccounts().then(list=>{setAccounts(list);for(const a of list.filter(a=>a.loggedIn)){void accountWhoami(a.platform).then(info=>setActualAccounts(prev=>({...prev,[a.platform]:info.loggedIn?info.name||'已登录（昵称不可用）':'登录已失效'}))).catch(()=>{});}}).catch(() => { /* 忽略 */ });
    fetchOutputs().then((roots) => {
      setProjectNames(Object.fromEntries(roots.filter(r=>r.type==='dir').map(r=>[r.path,r.meta?.title || r.name])));
      const files: OutputFile[] = [];
      const walk = (n: OutputFile) => {
        if (n.type === 'file') { if (n.kind === 'image' || n.kind === 'video') files.push(n); return; }
        for (const c of n.children || []) walk(c);
      };
      roots.forEach(walk);
      files.sort((a, b) => a.path.localeCompare(b.path, undefined, {numeric:true}));
      setMediaFiles(files);
    }).catch(() => { /* 忽略 */ });
  }, []);

  const loginOf = (key: string) => accounts.find((a) => a.platform === key)?.loggedIn ?? false;

  const toggle = (k: string) =>
    setPlatforms((prev) => prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]);
  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 2800); };
  const effective = (k: string) => overrides[k] ?? body;
  const empty = !title.trim() && !body.trim();
  const isVideoPath = (p: string) => /\.(mp4|mov|flv|mkv|avi|webm|m4v|wmv|ts|mpe?g)$/i.test(p);
  const toggleMedia = (path: string) =>
    setSelectedMedia((prev) => {
      if (prev.includes(path)) return prev.filter((x) => x !== path);
      // 通用规则：图片和视频不能同时；视频一次只发一个
      if (isVideoPath(path)) {
        if (prev.length && !prev.every(isVideoPath)) { showToast('图片和视频不能同时发布，请先取消已选图片'); return prev; }
        return [path]; // 视频单选
      }
      if (prev.some(isVideoPath)) { showToast('图片和视频不能同时发布，请先取消已选视频'); return prev; }
      return [...prev, path]; // 图片可多选（图文）
    });

  // A. 智能一稿多改（流式：逐字改写，直接流进每个平台卡片）
  const adapt = () => {
    if (empty || platforms.length === 0 || adapting) return;
    const sel = PLATFORMS.filter((p) => platforms.includes(p.key));
    const prompt =
      `请执行 /skill-content-repurposing：把下面这条内容改编到这些平台：${sel.map((p) => p.label).join('、')}。` +
      `务必参考该 SKILL 的 platform-specs 与改写配方，贴合各平台原生格式、语气与字数。\n` +
      `【硬性要求】输出各平台“可直接复制发布的纯文本正文”，禁止任何 Markdown 语法：不要 **加粗**、# 标题、---、表格、代码块、编号列表符号；` +
      `小红书可用 emoji 和 #话题标签，按平台习惯自然分行即可。\n` +
      `严格只按下面格式输出、每个平台之间用分隔线，不要任何额外说明：\n` +
      sel.map((p) => `===${p.label}===\n<该平台纯文本正文>`).join('\n') +
      `\n\n原始内容：\n标题：${title}\n正文：${body}`;

    setAdapting(true);
    let acc = '';
    const base = { ...overrides };
    adaptCtl.current = streamChat(
      prompt, persona, `adapt-${Date.now()}`,
      (chunk) => {                       // 逐字：实时解析并流进对应平台卡片
        acc += chunk;
        const map = parseSections(acc);
        const next = { ...base };
        for (const [label, text] of Object.entries(map)) {
          const key = LABEL2KEY[label];
          if (key && platforms.includes(key)) next[key] = text;
        }
        setOverrides(next);
      },
      () => {                            // 完成
        const hit = Object.keys(parseSections(acc)).length;
        setAdapting(false);
        showToast(hit ? `已生成 ${hit} 个平台版本` : '未能解析，可重试');
      },
      () => { setAdapting(false); showToast('改写失败，请重试'); },
    );
  };
  const stopAdapt = () => { adaptCtl.current?.abort(); setAdapting(false); };

  const performPrecheck = async () => {
    const prompt =
      `你是社媒发布审核助手。针对下面这条待发内容做两项检查，用简洁中文分点输出：\n` +
      `1. **合规风险**：是否含极限词/医疗功效/敏感或违规表述，列出问题词+替换建议；无则写"未见明显风险"。\n` +
      `2. **标题/钩子**：给标题打 1-10 分，并给 1-2 个更好的备选。\n` +
      `最后一行给「✅可发 / ⚠️建议修改」结论。\n\n待检内容：\n标题：${title}\n正文：${body}`;
    const content = `待发布内容：\n标题：${title}\n正文：${body}`;
    const [general, personaResult] = await Promise.all([
      runAgent(prompt),
      persona ? executeSkill('persona-check', content, persona) : Promise.resolve(null),
    ]);
    return `${general.response}\n\n---\n\n## 人设一致性\n\n${personaResult?.response || '未选择画像，已跳过人设一致性检查。'}`;
  };

  // C. 发布前一键预检
  const check = async () => {
    if (empty) return;
    setChecking(true); setCheckResult('');
    try {
      setCheckResult(await performPrecheck());
    } catch (e) {
      setCheckResult(e instanceof Error ? e.message : '预检失败');
    } finally { setChecking(false); }
  };

  // D. 一键发布（真发布，二次确认）
  const publishAll = async () => {
    if (empty || publishing || checking) return;
    const targets = PLATFORMS.filter((p) => platforms.includes(p.key) && PUBLISHABLE.has(p.key));
    if (targets.length === 0) {
      showToast('所选平台暂不支持一键发布（B站请用「复制」或终端 biliup）');
      return;
    }
    setChecking(true);
    try {
      setCheckResult(await performPrecheck());
    } catch (e) {
      setCheckResult(`预检失败：${e instanceof Error ? e.message : '未知错误'}\n\n预检仅用于提醒，不会阻止你继续发布。`);
    } finally {
      setChecking(false);
    }
    const okToSend = window.confirm(
      `发布前预检已执行，结果已显示在页面中。人设评分只做提醒，不会阻止发布。\n\n` +
      `即将【真实发布】到：${targets.map((t) => t.label).join('、')}。\n` +
      `这会公开发布到你的账号，确定继续？`);
    if (!okToSend) return;

    setPublishing(true);
    for (const t of targets) {
      if (!loginOf(t.key)) {
        setPub((r) => ({ ...r, [t.key]: { status: 'fail', msg: '未登录 · 去账号页登录' } }));
        continue;
      }
      if (MEDIA_REQUIRED.has(t.key) && selectedMedia.length === 0) {
        setPub((r) => ({ ...r, [t.key]: { status: 'fail', msg: '需附带图片/视频' } }));
        continue;
      }
      if (VIDEO_ONLY.has(t.key) && !selectedMedia.some((p) => VIDEO_RE.test(p))) {
        setPub((r) => ({ ...r, [t.key]: { status: 'fail', msg: `${t.label}只能发视频，请从内容库选一个视频` } }));
        continue;
      }
      setPub((r) => ({ ...r, [t.key]: { status: 'publishing', msg: '发布中…可能需 1-2 分钟' } }));
      try {
        const res = await publishNow(t.key, { title, body: effective(t.key), media: selectedMedia, tags },brandId);
        if (res.async) {
          // 抖音：异步发布，轮询状态；风控触发短信墙时弹输入框（条件触发，没触发就直接跑完）
          await pollAsyncPublish(t.key, t.label);
        } else {
          setPub((r) => ({
            ...r,
            [t.key]: res.ok
              ? { status: 'ok', msg: '已发布 ✅' }
              : { status: 'fail', msg: res.detail || res.message || '发布失败' },
          }));
        }
      } catch (e) {
        setPub((r) => ({ ...r, [t.key]: { status: 'fail', msg: e instanceof Error ? e.message : '发布失败' } }));
      }
    }
    setPublishing(false);
    showToast('发布流程结束，见各平台卡片状态');
  };

  // 异步发布轮询（抖音）：直到 success/error；遇 sms_required/verifying 弹短信窗口
  const pollAsyncPublish = (key: string, label: string) => new Promise<void>((resolve) => {
    const started = Date.now();
    const iv = setInterval(async () => {
      if (Date.now() - started > 15 * 60 * 1000) {   // 15min 兜底
        clearInterval(iv); setPubSms(null);
        setPub((r) => ({ ...r, [key]: { status: 'fail', msg: '发布超时' } }));
        resolve(); return;
      }
      let s;
      try { s = await publishStatus(key,brandId); } catch { return; }  // 单次失败忽略
      if (s.state === 'sms_required' || s.state === 'verifying') {
        setPubSms({ platform: key, name: label, state: s.state, message: s.message });
        setPub((r) => ({ ...r, [key]: { status: 'publishing', msg: s.message || '需短信验证' } }));
      } else if (s.state === 'success') {
        clearInterval(iv); setPubSms(null);
        setPub((r) => ({ ...r, [key]: { status: 'ok', msg: '已发布 ✅' } }));
        resolve();
      } else if (s.state === 'error') {
        clearInterval(iv); setPubSms(null);
        setPub((r) => ({ ...r, [key]: { status: 'fail', msg: s.message || '发布失败' } }));
        resolve();
      } else {
        setPub((r) => ({ ...r, [key]: { status: 'publishing', msg: s.message || '发布中…' } }));
      }
    }, 2500);
  });

  const submitPubSms = async () => {
    if (!pubSms) return;
    const code = pubSmsCode.replace(/\D/g, '');
    if (code.length < 4) { showToast('验证码应为 4-6 位数字'); return; }
    setPubSmsBusy(true);
    try {
      await submitPublishSms(pubSms.platform, code,brandId);
      setPubSmsCode('');
      setPubSms((p) => p && ({ ...p, state: 'verifying', message: '正在验证验证码…' }));
    } catch (e) {
      showToast(e instanceof Error ? e.message : '提交失败');
    } finally {
      setPubSmsBusy(false);
    }
  };

  const copyFor = (key: string) => {
    const text = (title ? title + '\n\n' : '') + effective(key);
    navigator.clipboard?.writeText(text);
    setCopied(key); setTimeout(() => setCopied(''), 1400);
  };
  const addToCalendar = async (key: string) => {
    if (empty) return;
    const d = new Date();
    await createSchedule({
      title: title.trim() || effective(key).slice(0, 20), date: d.toISOString().slice(0, 10),
      platform: PLATFORMS.find((p) => p.key === key)?.label || '', time: '', status: 'draft', note: effective(key),
    });
    showToast('已存为草稿并加入今天的日历');
  };

  const canPublish = !readOnly && platforms.some((k) => PUBLISHABLE.has(k));

  return (
    <div className="publish-page">
      <fieldset className="publish-editor" disabled={readOnly}>
        <PageTitle><IconPublish size={21} /> 发布中心</PageTitle>
        <p>当前品牌：{brandName} · 发布使用账号页的实际平台登录态</p>
        <p>实际发布账号：{platforms.map(key=>`${PLATFORMS.find(p=>p.key===key)?.label || key}：${actualAccounts[key] || (loginOf(key)?'正在核验账号…':'未登录')}`).join('；')}</p>
        <p className="page-subtitle">一次编辑 → AI 一键改写成各平台版本 → 预检 → 附媒体 → 一键真发布。</p>

        <button className="btn btn-sm" disabled={adapting || checking || publishing} onClick={() => setImportOpen(true)}>从内容库导入</button>
        {source && <div className="import-source">来源：{source.projectTitle}<br />文案：{source.documentPath || '仅素材'}</div>}
        <label className="field-label">标题</label>
        <input className="field" value={title} placeholder="标题（部分平台需要）"
          onChange={(e) => setTitle(e.target.value)} />
        <label className="field-label">正文（母版）</label>
        <textarea className="field" style={{ minHeight: 180 }} value={body}
          placeholder="写下你的内容，右侧按各平台规则实时预览；点「一键适配」让 AI 分平台改写…"
          onChange={(e) => setBody(e.target.value)} />

        <label className="field-label">话题标签 <span style={{ color: 'var(--text-secondary)', fontWeight: 400, fontSize: 12 }}>（逗号分隔，如「AI,职场,干货」；小红书会用 # 联想真正绑定话题）</span></label>
        <input className="field" value={tags} placeholder="AI,职场,干货"
          onChange={(e) => setTags(e.target.value)} />

        <label className="field-label">发布平台</label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {PLATFORMS.map((p) => (
            <button key={p.key} className={`chip ${platforms.includes(p.key) ? 'active' : ''}`}
              onClick={() => toggle(p.key)}>{p.label}</button>
          ))}
        </div>

        <label className="field-label" style={{ marginTop: 14 }}>
          媒体附件 {selectedMedia.length > 0 && <span className="pv-badge">{selectedMedia.length} 个</span>}
          <span style={{ color: 'var(--text-secondary)', fontWeight: 400, fontSize: 12 }}>（小红书/抖音/快手/微信视频号/B站必需，从内容库选；抖音、视频号、B站须为视频）</span>
        </label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="btn btn-sm" onClick={() => setShowPicker((v) => !v)}>
            <IconSkills size={13} /> {showPicker ? '收起' : '选择媒体'}
          </button>
          {selectedMedia.map((path) => {
            const file = mediaFiles.find(f=>f.path===path) || {name:path.split('/').pop() || path,path,type:'file' as const,kind:isVideoPath(path)?'video' as const:'image' as const};
            return <div key={path} className="media-chip" title={path}>
              <button aria-label={`预览 ${file.name}`} style={{border:0,background:'transparent',padding:0,cursor:'pointer'}} onClick={() => setLightbox({files:selectedMedia.map(p=>mediaFiles.find(f=>f.path===p) || {name:p.split('/').pop() || p,path:p,type:'file',kind:isVideoPath(p)?'video':'image'}),index:selectedMedia.indexOf(path),title:source?.projectTitle || path.split('/')[0]})}>
                {file.kind==='image'?<img src={mediaUrl(path)} alt={file.name} />:<span>🎬</span>}
              </button>
              <button className="media-x" aria-label={`移除 ${file.name}`} onClick={() => toggleMedia(path)}>×</button>
            </div>;
          })}
        </div>
        {showPicker && <>
          <label className="field-label">按文章查看素材</label>
          <select className="field" aria-label="媒体文章筛选" value={mediaProject} onChange={e=>setMediaProject(e.target.value)}>
            <option value="">全部文章</option>
            {Object.entries(projectNames).map(([path,name])=><option key={path} value={path}>{name}</option>)}
          </select>
          <div className="import-media-grid">
            {mediaFiles.filter(f=>!mediaProject || f.path.startsWith(mediaProject+'/')).map((f,i,files)=><div key={f.path} className={`import-media-tile ${selectedMedia.includes(f.path)?'selected':''}`} title={f.path}>
              {f.kind==='image'?<img src={mediaUrl(f.path)} alt={f.name} loading="lazy" />:<video src={mediaUrl(f.path)} muted preload="metadata" />}
              <label><input type="checkbox" checked={selectedMedia.includes(f.path)} onChange={()=>toggleMedia(f.path)} />{f.name}</label>
              <small>{projectNames[f.path.split('/')[0]] || f.path.split('/')[0]}</small>
              <button className="btn btn-sm" onClick={()=>setLightbox({files,index:i,title:projectNames[f.path.split('/')[0]] || f.path.split('/')[0]})}>{f.kind==='video'?'播放预览':'放大预览'}</button>
            </div>)}
            {!mediaFiles.some(f=>!mediaProject || f.path.startsWith(mediaProject+'/')) && <p>该文章暂无图片或视频。</p>}
          </div>
        </>}

        <div className="publish-actions">
          {adapting ? (
            <button className="btn btn-sm" onClick={stopAdapt}><IconStop size={13} /> 停止生成</button>
          ) : (
            <button className="btn btn-sm btn-primary" disabled={empty || platforms.length === 0} onClick={adapt}>
              <IconSkills size={14} /> 一键适配各平台
            </button>
          )}
          <button className="btn btn-sm" disabled={empty || checking || adapting} onClick={check}>
            <IconCheck size={14} /> {checking ? '预检中…' : '发布前预检'}
          </button>
          <button className="btn btn-sm" disabled={empty} onClick={() => addToCalendar(platforms[0] || 'xiaohongshu')}>
            <IconCalendar size={14} /> 存草稿并排期
          </button>
          <button className="btn btn-sm btn-primary" disabled={empty || publishing || checking || !canPublish}
            title={canPublish ? '真实发布到已登录平台' : '所选平台无一键发布（B站走终端 biliup）'}
            onClick={publishAll}>
            <IconPublish size={14} /> {publishing ? '发布中…' : '一键发布'}
          </button>
          <button className="btn btn-sm btn-ghost" disabled={empty || adapting}
            onClick={() => { setTitle(''); setBody(''); setTags(''); setOverrides({}); setSelectedMedia([]); setSource(undefined); setMediaProject(''); setQrTask(null); setCheckResult(''); setPub({}); showToast('已清空'); }}>
            <IconTrash size={13} /> 清空
          </button>
        </div>
        {adapting && <div className="adapt-hint"><span className="live-pulse" />AI 正在逐字改写各平台版本…可随时停止。</div>}
        <p className="publish-saved-note">草稿已自动保存，切换页面/刷新回来内容都在。一键发布仅对「已登录 + 媒体齐全」的平台生效。</p>
        {checkResult && (
          <div className="panel" style={{ marginTop: 14 }}>
            <div className="panel-title"><IconCheck size={14} /> 发布前预检</div>
            <div className="skill-body-md" dangerouslySetInnerHTML={{ __html: renderMarkdown(checkResult) }} />
          </div>
        )}
      </fieldset>

      <div className="publish-previews">
        {platforms.length === 0 && <div className="dash-empty">选择至少一个平台查看预览</div>}
        {PLATFORMS.filter((p) => platforms.includes(p.key)).map((p) => {
          const text = effective(p.key);
          const textCount = Array.from(text).length;
          const over = textCount > p.bodyLimit;
          const titleOver = p.titleLimit != null && Array.from(title).length > p.titleLimit;
          const isEdit = editing === p.key;
          const ps = pub[p.key];
          const publishable = PUBLISHABLE.has(p.key);
          const logged = loginOf(p.key);
          return (
            <div key={p.key} className={`card pv-card pv-${p.key}`}>
              <div className="pv-head">
                <span className="pv-plat">
                  {p.label}
                  {overrides[p.key] != null && <span className="pv-badge">AI 版</span>}
                  {publishable && (logged
                    ? <span className="pv-badge pv-badge-ok">已登录</span>
                    : <span className="pv-badge">未登录</span>)}
                </span>
                <span className={`pv-count ${over ? 'over' : ''}`}>{textCount}/{p.bodyLimit}</span>
              </div>
              <div className="pv-body">
                {p.titleLimit != null && (
                  <div className={`pv-title ${titleOver ? 'over' : ''}`}>{title || <span className="pv-ph">标题…</span>}</div>
                )}
                {isEdit
                  ? <textarea className="field" style={{ minHeight: 120 }} value={text} autoFocus
                      onChange={(e) => setOverrides((o) => ({ ...o, [p.key]: e.target.value }))} />
                  : <div className="pv-text">{text || <span className="pv-ph">正文预览…</span>}{adapting && overrides[p.key] != null && <span className="streaming-cursor" />}</div>}
              </div>
              {ps && (
                <div className={`pv-pubstate ${ps.status}`}>
                  {ps.status === 'publishing' && <span className="live-pulse" />}
                  {ps.status === 'ok' ? '✅ ' : ps.status === 'fail' ? '⚠️ ' : ''}{ps.msg}
                </div>
              )}
              <div className="pv-foot">
                <span className="pv-hint">{p.hint}{over ? ' · 已超字数' : ''}</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  {p.key === 'xiaohongshu' && (
                    <button className="pv-copy" disabled={qrBusy||readOnly} onClick={() => void generateQr()}>手机扫码发布</button>
                  )}
                  <button className="pv-copy" disabled={readOnly} onClick={() => setEditing(isEdit ? null : p.key)}>
                    <IconEdit size={13} />{isEdit ? '完成' : '编辑'}
                  </button>
                  <button className="pv-copy" onClick={() => copyFor(p.key)}>
                    {copied === p.key ? <IconCheck size={13} /> : <IconCopy size={13} />}{copied === p.key ? '已复制' : '复制'}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {importOpen && <PublishImportDialog initialProject={source?.projectPath}
        hasDraft={!!(title || body || tags || selectedMedia.length || Object.keys(overrides).length)}
        onClose={()=>setImportOpen(false)} onImport={applyImport} />}
      {lightbox && <MediaLightbox files={lightbox.files} initialIndex={lightbox.index} projectTitle={lightbox.title} onClose={()=>setLightbox(null)} />}

      {qrOpen && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setQrOpen(false); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="小红书手机扫码发布" style={{ maxWidth: 440 }}>
            <h3>小红书 · 手机扫码发布</h3>
            <p>电脑需保持运行并联网。iPhone / iPad 用 Safari 扫描 HTTPS 二维码后，点击「保存全部图片到相册」，在系统分享面板选择「存储图像」，复制文案后打开小红书手动选图或选视频并粘贴；跳转不会自动导入内容。安卓可在预览页尝试打开小红书。无需在 lumi 登录小红书。</p>
            {qrBusy && <p>正在建立 HTTPS 中转并生成二维码，首次可能需要约 30 秒…</p>}
            {qrError && <p role="alert" style={{ color: 'var(--red)' }}>{qrError}</p>}
            {qrTask && <>
              {qrTask.warning && <p role="alert" style={{ color: 'var(--red)' }}>{qrTask.warning}</p>}
              {qrTask.secure && <p>HTTPS 链接及图片通过 Cloudflare 临时中转，无需同一 Wi-Fi；请仅分享给需要访问的人。</p>}
              {qrTask.options.length > 1 && <label>电脑网络地址
                <select className="field" value={qrAddress} onChange={(e) => setQrAddress(Number(e.target.value))}>
                  {qrTask.options.map((o, i) => <option key={o.address} value={i}>{o.address}</option>)}
                </select>
              </label>}
              {qrStale || qrExpired ? <p role="alert" style={{ color: 'var(--red)' }}>{qrStale ? '文案或素材已修改，请重新生成二维码。' : '二维码已过期，请重新生成。'}</p> : <>
                <img src={qrTask.options[qrAddress].qr} alt="小红书发布预览二维码" style={{ display: 'block', width: 250, maxWidth: '100%', margin: '12px auto', background: 'white' }} />
                <p>有效至 {new Date(qrTask.expiresAt * 1000).toLocaleTimeString('zh-CN')}（30 分钟）</p>
                <a href={qrTask.options[qrAddress].url} target="_blank" rel="noreferrer" style={{ overflowWrap: 'anywhere' }}>{qrTask.options[qrAddress].url}</a>
              </>}
            </>}
            <p>请在 App 内检查内容并确认发布。扫码和跳转不会标记为已发布。若无法访问，请检查网络地址、VPN 或防火墙；微信内请转到系统浏览器。</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn btn-sm" onClick={() => setQrOpen(false)}>关闭</button>
              <button className="btn btn-sm btn-primary" disabled={qrBusy||readOnly} onClick={() => void generateQr()}>重新生成</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast ok"><span className="toast-icon">✓</span>{toast}</div>}

      {pubSms && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setPubSms(null); }}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380 }}>
            <h3 style={{ margin: '0 0 4px' }}>发布验证 · {pubSms.name}</h3>
            <p style={{ fontSize: 13, color: /错误|过期|失败|重新|未完成|不正确|失效/.test(pubSms.message || '') ? 'var(--red)' : 'var(--text-secondary)' }}>
              {pubSms.message || '平台风控要求短信验证，验证码已发到你手机，请输入：'}
            </p>
            {pubSms.state === 'verifying' ? (
              <div className="dash-empty" style={{ padding: 16 }}>正在验证验证码…</div>
            ) : (
              <>
                <input inputMode="numeric" autoFocus
                  placeholder="请输入手机收到的验证码" value={pubSmsCode}
                  onChange={(e) => setPubSmsCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  onKeyDown={(e) => { if (e.key === 'Enter') submitPubSms(); }}
                  style={{ width: '100%', boxSizing: 'border-box', textAlign: 'center',
                    letterSpacing: 6, fontSize: 20, padding: '10px 12px', margin: '4px 0 10px',
                    border: '1px solid var(--border)', borderRadius: 8 }} />
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button className="btn btn-sm btn-ghost" onClick={() => setPubSms(null)}>关闭</button>
                  <button className="btn btn-sm btn-primary" disabled={pubSmsBusy} onClick={submitPubSms}>
                    {pubSmsBusy ? '提交中…' : '提交验证码'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
