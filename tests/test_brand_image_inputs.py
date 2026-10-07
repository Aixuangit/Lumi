"""Verify original + brand asset ordering without contacting an image provider."""
import importlib.util
import sys
from pathlib import Path
from types import SimpleNamespace
import pytest
from PIL import Image

SCRIPTS=Path(__file__).resolve().parents[1]/'skills/shared/scripts'
sys.path.insert(0,str(SCRIPTS))
spec=importlib.util.spec_from_file_location('brand_ai_image',SCRIPTS/'ai_image.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    def deny(*args): raise AssertionError('Network forbidden in image tests')
    monkeypatch.setattr(module, '_open', deny)


def args(tmp_path):
    files=[]
    for i in range(3):
        path=tmp_path/f'{i}.png';Image.new('RGB',(10,10),(i*60,10,10)).save(path);files.append(str(path))
    return SimpleNamespace(prompt='改为自己的品牌商品',image=files[0],reference_image=files[1:],mask=None,n=1,size='1024x1536',mode=None,output=str(tmp_path/'out.png'),format='png',poll_interval=1,timeout=5,resolution='2k')


def test_async_and_agnes_keep_input_order(tmp_path,monkeypatch):
    a=args(tmp_path);captured=[]
    monkeypatch.setattr(module,'encode_image_data_uri',lambda path:path)
    monkeypatch.setattr(module,'load_and_require',lambda:('https://api.apimart.ai/v1','model','secret',None))
    monkeypatch.setattr(module,'run_async',lambda b,k,p,*rest:captured.append(p) or [])
    module.cmd_img2img(a)
    assert captured[0]['image_urls']==[a.image,*a.reference_image]
    monkeypatch.setattr(module,'load_and_require',lambda:('https://agnes.example/v1','model','secret',None))
    monkeypatch.setattr(module,'detect_provider',lambda _:'agnes')
    monkeypatch.setattr(module,'_agnes_generate',lambda b,k,m,p,args,images:captured.append(images) or {})
    monkeypatch.setattr(module,'save_sync_data',lambda *args:[])
    module.cmd_img2img(a)
    assert captured[1]==[a.image,*a.reference_image]


def test_multipart_preserves_original_and_references(tmp_path,monkeypatch):
    a=args(tmp_path);captured=[]
    monkeypatch.setattr(module,'_encode_multipart',lambda fields,files:(captured.extend(files) or b'body','multipart/form-data; boundary=test'))
    class Response:
        def __enter__(self):return self
        def __exit__(self,*args):pass
        def read(self):return b'{"data":[]}'
    monkeypatch.setattr(module,'_open',lambda *args:Response())
    module._post_edits_multipart('https://example.com/v1','secret','model',a.prompt,a)
    assert [f[0] for f in captured]==['image[]']*3
    assert [f[1] for f in captured]==['0.png','1.png','2.png']
    captured.clear();a.reference_image=[]
    module._post_edits_multipart('https://example.com/v1','secret','model',a.prompt,a)
    assert [f[0] for f in captured]==['image']


@pytest.mark.parametrize('endpoint', ['generations','edits','variations'])
def test_complete_image_endpoint_is_normalized(endpoint, monkeypatch):
    monkeypatch.delenv('IMG_API_VERSION', raising=False)
    base = f'https://example.org/api/v3/images/{endpoint}/'
    assert module._api_url(base, 'images/generations') == 'https://example.org/api/v3/images/generations'
    assert module._api_url(base, 'images/edits') == 'https://example.org/api/v3/images/edits'


def test_normalized_image_endpoint_preserves_query(monkeypatch):
    monkeypatch.setenv('IMG_API_VERSION', '2026-01-01')
    result = module._api_url('https://example.org/v1/images/generations?region=test', 'images/edits')
    assert result == 'https://example.org/v1/images/edits?region=test&api-version=2026-01-01'
