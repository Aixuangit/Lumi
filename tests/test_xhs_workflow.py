from lumi.persona import chat_turn_message


def test_reference_workflow_survives_imported_context():
    message = '已导入品牌与参考资料 https://www.xiaohongshu.com/explore/example\n根据参考资料进行改写改图，用于小红书发布'
    result = chat_turn_message(message, None)
    assert result.startswith(message)
    assert 'skills/xhs-note-recreate/SKILL.md' in result
    assert '只有Logo不能证明商品外观或包装' in result
    assert '禁止静默改成文生图' in result
    assert '调用img2img整张重新生成' in result
    assert '资料库图片为视觉参考' in result
    assert '仅贴Logo判失败' in result
    assert '只有用户明确要求局部修改时才局部编辑' in result
    assert '未明确选产品时直接复刻资料库图中的产品' in result
    assert '不从品牌库挑选或替换' in result
    assert '仅选品牌或上传Logo不代表选择替换产品' in result
    assert '不因缺少品牌实物图而暂停直接复刻' in result
    assert result.index('内部·小红书') > result.index(message)


def test_unrelated_chat_does_not_get_reference_workflow():
    assert '内部·小红书' not in chat_turn_message('写一个Python脚本', None)
    assert '内部·小红书' not in chat_turn_message('写一篇小红书新笔记', None)
