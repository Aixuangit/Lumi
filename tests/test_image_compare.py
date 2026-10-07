import sys
from pathlib import Path

import pytest
from PIL import Image, ImageDraw, ImageEnhance

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"skills/shared/scripts"))
from image_compare import compare_images
import ai_image


@pytest.fixture
def scene(tmp_path):
    image=Image.new('RGB',(200,260),'#dcb178')
    draw=ImageDraw.Draw(image)
    draw.ellipse((20,90,150,230),fill='#894321')
    draw.rectangle((70,5,180,60),fill='#ececec')
    path=tmp_path/'source.png';image.save(path)
    return image,path


def test_reencoding_and_metadata_do_not_count_as_new_image(scene,tmp_path):
    image,source=scene
    output=tmp_path/'output.webp';image.save(output,lossless=True)
    assert compare_images(source,output)['status']=='identical'
    output=tmp_path/'compressed.jpg';image.save(output,quality=95)
    assert compare_images(source,output)['status']=='near_identical'


def test_tone_changes_do_not_pass_as_regeneration(scene,tmp_path):
    image,source=scene
    output=tmp_path/'tone.png'
    ImageEnhance.Brightness(image).enhance(1.03).save(output)
    assert compare_images(source,output)['status']=='near_identical'


def test_new_scene_details_are_not_blocked(scene,tmp_path):
    image,source=scene
    ImageDraw.Draw(image).ellipse((80,120,195,245),fill='#472216')
    output=tmp_path/'new.png';image.save(output)
    assert compare_images(source,output)['status']=='different'


def test_guard_preserves_failed_return_outside_deliverables(scene,tmp_path):
    image,source=scene
    output=tmp_path/'image_01.jpg';image.save(output,quality=95)
    with pytest.raises(SystemExit) as exc:
        ai_image._check_new_images([str(source)],[output])
    assert exc.value.code==3
    assert not output.exists()
    assert len(list((tmp_path/'assets').glob('unchanged-*.jpg')))==1
    assert (tmp_path/'assets/image_01.jpg.comparison.json').is_file()
    assert source.exists()


def test_same_output_as_input_rejected_before_call(scene,monkeypatch):
    _,source=scene
    monkeypatch.setattr(ai_image,'load_and_require',lambda:pytest.fail('Must reject before API configuration'))
    args=ai_image.parse_args(['img2img','--prompt','test','--image',str(source),'--output',str(source)])
    with pytest.raises(SystemExit):ai_image.cmd_img2img(args)


def test_img2img_checks_downloaded_result_not_only_prompt(scene,tmp_path,monkeypatch):
    image,source=scene
    output=tmp_path/'out.png'
    monkeypatch.setattr(ai_image,'load_and_require',lambda:('https://example.org/v1','seedream-test','test',None))
    monkeypatch.setattr(ai_image,'_seedream_generate',lambda *a,**kw:{})
    def saved(*args):
        image.save(output)
        return [output]
    monkeypatch.setattr(ai_image,'save_sync_data',saved)
    args=ai_image.parse_args(['img2img','--prompt','new photo','--image',str(source),'--output',str(output),'--require-new-image'])
    with pytest.raises(SystemExit) as exc:ai_image.cmd_img2img(args)
    assert exc.value.code==3
    assert not output.exists()
