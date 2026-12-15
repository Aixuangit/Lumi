"""Lumi 画像（Profile）共享助手 —— CLI / Web / skill 三入口的单一真相源。

历史上三处各写一份画像逻辑，且 CLI 还残留全局 USER.md（并发竞态）。
统一到这里后：画像一律**作为消息内联**注入（`我当前使用的画像是「X」。`），
每轮直接携带已保存的六维资料，由 OpenClaw 按任务凝练，每个请求自包含，无全局文件污染。
参见 docs/prompt-stack.md。
"""

from __future__ import annotations

from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
PROFILES_DIR = PROJECT_ROOT / "profiles"

# 六维画像文件的固定顺序（identity/style/... 先，其余 .md 追加在后）
_FILE_ORDER = [
    "identity.md", "style.md", "audience.md",
    "platforms.md", "preferences.md", "memory.md",
]


def list_personas() -> list[str]:
    """列出所有可用画像目录名（排除下划线开头的内部目录）。"""
    if not PROFILES_DIR.is_dir():
        return []
    return sorted(
        d.name for d in PROFILES_DIR.iterdir()
        if d.is_dir() and not d.name.startswith("_")
    )


def profile_exists(name: str) -> bool:
    """检查画像目录是否存在。"""
    return (bool(name) and not name.startswith((".", "_"))
            and "/" not in name and "\\" not in name and (PROFILES_DIR / name).is_dir())


def load_profile_text(name: str) -> str:
    """读取画像文件夹，按固定顺序拼接所有非空 .md。画像不存在返回空串。"""
    profile_dir = PROFILES_DIR / name
    if not profile_exists(name):
        return ""
    parts: list[str] = []
    for filename in _FILE_ORDER:
        filepath = profile_dir / filename
        if filepath.is_file():
            text = filepath.read_text(encoding="utf-8").strip()
            if text:
                parts.append(text)
    for filepath in sorted(profile_dir.glob("*.md")):
        if filepath.name not in _FILE_ORDER:
            text = filepath.read_text(encoding="utf-8").strip()
            if text:
                parts.append(text)
    return "\n\n---\n\n".join(parts)


def persona_prefix(name: str | None) -> str:
    """把画像作为消息前缀内联。无画像或画像不存在时返回空串。

    明确账号记忆作用域，避免 OpenClaw 的全局 MEMORY.md 污染并行画像会话。
    """
    if name and profile_exists(name):
        return (
            f"我当前使用的画像是「{name}」。"
            f"本会话的账号长期记忆仅使用 profiles/{name}/memory.md，"
            "不要使用工作区全局 MEMORY.md 作为账号记忆。"
            "以下为本轮已保存的画像资料，按当前任务采用定位、风格、受众、平台和红线；"
            "标注待补充或待分析的内容不代表已确认事实。画像用于账号表达，不替代品牌产品事实。\n"
            f"<current_profile>\n{load_profile_text(name)}\n</current_profile>\n"
        )
    return ""


# --- 每轮行为提醒（抗长对话指令衰减）----------------------------------------
# AGENTS.md / SOUL.md 是系统提示，只在会话开头最「新鲜」；长对话里后续追问，
# 模型对系统提示的注意力会衰减 → 常见现象「开头会查 SKILL、后面就凭记忆裸做」。
# 把最关键的反射每轮在消息末尾重申一次（放末尾借近因效应），成本极低，
# 显著提升后续轮次的 SKILL 命中率。仅用于对话入口；单跑某个 SKILL 不必加。
TURN_REMINDER = (
    "〔内部提醒·非用户所说，勿复述、勿回显〕本轮动手前先查技能库："
    "有对应或相邻的 SKILL 就读进来、按它的流程/数据源/工具做，别凭记忆或通用知识裸做；"
    "五层（含制作层：图文/图/视频/成片/长稿等）都由你自己按对应 SKILL 产出成品文件到 outputs/；"
    "问「我的账号/帖子/粉丝/最近发了啥」先查已登录账号、别回问用户要账号名；"
    "要发到公开平台的文案/评论绝不写入密钥/内部地址/代理/路径/env 名等敏感信息，也别随手自曝「由 AI 生成/某工具做的」。"
    "图片制作默认不主动添加「AI生成」「ai生成」「AI generated」字样或制作工具署名；"
    "将此要求写入生图/改图提示词，保留用户要求的正文与品牌Logo。"
    "Seedream 同步生图/改图使用共享脚本默认的 watermark=false，不能只靠提示词关水印。"
    "交付前逐张查看；服务端仍附带标注时如实说明，不能声称提示词保证无标注。"
)


def turn_reminder() -> str:
    """返回每轮行为提醒文案。"""
    return TURN_REMINDER


XHS_RECREATE_REMINDER = (
    "〔内部·小红书参考改写验收流程，勿回显〕"
    "先核对本次请求是参考改写/改图还是用户明确要求新设计；有参考原图的改图任务先读 "
    "skills/xhs-note-recreate/SKILL.md，不得默认转 card-xiaohongshu 或 text2img。"
    "先逐张真实查看本会话原图，核对已选产品、品牌事实及本地商品/包装/Logo素材。"
    "未明确选产品时直接复刻资料库图中的产品，不从品牌库挑选或替换，不追问选产品，"
    "不因缺少品牌实物图而暂停直接复刻；仅选品牌或上传Logo不代表选择替换产品。"
    "只有用户明确选择或指定替换产品时才输入该产品素材并替换；只有Logo不能证明商品外观或包装。"
    "复购、顾客评价、规格、口味、价格、加热秒数、储存配送和历史年限须有本品牌依据；"
    "资料冲突不编造；缺所选替换产品的必要实物时列出缺项，仅暂停受影响的替换图片。"
    "有依据后写逐图重生成方案，以本次导入的资料库图片为视觉参考，"
    "默认只输入对应参考图调用img2img整张重新生成；参考图不是必须保留像素的编辑底图。"
    "未选产品时按参考产品、构图、场景、风格、光线与叙事直接复刻，文字按用户要求处理；"
    "擅自换产品判失败，不自行设计替代商品或背景。"
    "保留产品身份与参考风格，但重新生成切片排列、轮廓、反光等具体细节，不能要求保留全部像素。"
    "整张重生成必须传--require-new-image，检查comparison.json；原图退回或近乎未变不能标ready。"
    "默认禁止仅增加Logo、覆盖原文或局部换标，只有用户明确要求局部修改时才局部编辑。"
    "接口不支持图片输入或参考生成失败时保留失败状态，禁止静默改成文生图。"
    "首张与参考图及实物对照查看，仅贴Logo判失败；品牌字形/Logo、商品真实性、参考风格、尺寸比例通过后再继续；"
    "全部逐张查看并核对正文和事实才可标ready。非空、张数、密度、安全扫描通过不等于可发布。"
    "保留原始尺寸比例；1024x1440不是3:4，不得拉伸冒充。交付准确标题、正文、标签和有序图片，"
    "说明缺项与实际验收结果，重新制作使用新项目目录，保留旧版本。"
)


def xhs_workflow_reminder(message: str) -> str:
    """Repeat the relevant workflow at the turn boundary, including imported references."""
    platform = '小红书' in message or 'xiaohongshu.com/' in message
    reference_work = any(term in message for term in ('改图', '复刻', '参考资料', '参考笔记', '参考原图'))
    return XHS_RECREATE_REMINDER if platform and reference_work else ''


def chat_turn_message(user_message: str, name: str | None) -> str:
    """构造发给 OpenClaw 的一轮对话消息：画像前缀（如有）+ 用户原文 + 末尾行为提醒。

    末尾提醒对抗长对话里「忘记先查 SKILL」的指令衰减（见 TURN_REMINDER）。
    对用户不可见（前端只显示用户原文），只进 OpenClaw 上下文。
    """
    prefix = persona_prefix(name)
    head = f"{prefix}\n\n" if prefix else ""
    reminders = "\n\n".join(filter(None, (turn_reminder(), xhs_workflow_reminder(user_message))))
    return f"{head}{user_message}\n\n{reminders}"
