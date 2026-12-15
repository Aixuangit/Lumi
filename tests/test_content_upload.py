import io
import tempfile
import unittest
from pathlib import Path

import httpx
from PIL import Image
from lumi.content_upload import upload_content, ContentUploadError


class ContentUploadTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.path = Path(self.directory.name) / 'image.png'
        Image.new('RGB', (8, 8), 'red').save(self.path)
        self.requests = []

    def tearDown(self):
        self.directory.cleanup()

    def handler(self, request):
        self.requests.append(request)
        return httpx.Response(200, json={'id': 'content-1', 'duplicate': len(self.requests) > 1, 'status': 'available'})

    def call(self, title='测试', transport=None, **extra):
        return upload_content(title, '正文', '生活', [self.path], url='https://example.com', key='secret', transport=transport or httpx.MockTransport(self.handler), **extra)

    def test_idempotency_and_no_secret_in_result(self):
        first = self.call()
        self.call()
        assert self.requests[0].content == self.requests[1].content or b'name="idempotency_key"' in self.requests[1].content
        def upload_id(request):
            return request.content.split(b'name="idempotency_key"\r\n\r\n')[1].split(b'\r\n')[0]
        assert upload_id(self.requests[0]) == upload_id(self.requests[1])
        self.call('修改后标题')
        assert upload_id(self.requests[0]) != upload_id(self.requests[2])
        assert 'secret' not in str(first)
        assert self.requests[0].headers['authorization'] == 'Bearer secret'
        assert '#生活'.encode() in self.requests[0].content

    def test_category_is_forwarded_without_changing_idempotency(self):
        self.call(category='starter')
        self.call(category='daily')
        self.call()
        for request, category in zip(self.requests, ('starter', 'daily', 'daily')):
            value = request.content.split(b'name="category"\r\n\r\n')[1].split(b'\r\n')[0]
            self.assertEqual(value.decode(), category)
        ids = [request.content.split(b'name="idempotency_key"\r\n\r\n')[1].split(b'\r\n')[0] for request in self.requests]
        self.assertEqual(len(set(ids)), 1)

    def test_invalid_category_does_not_send_request(self):
        with self.assertRaisesRegex(ContentUploadError, '请选择起号库或日常库'):
            self.call(category='unknown')
        self.assertEqual(self.requests, [])

    def test_timeout_safe_retry_message(self):
        def failed(request):
            raise httpx.ReadTimeout('timeout', request=request)
        with self.assertRaisesRegex(ContentUploadError, '相同内容不会重复入库'):
            self.call(transport=httpx.MockTransport(failed))

    def test_validation_and_upstream_auth(self):
        with self.assertRaisesRegex(ContentUploadError, '标题当前'):
            self.call('长' * 21)
        with self.assertRaisesRegex(ContentUploadError, '上传密钥无效'):
            self.call(transport=httpx.MockTransport(lambda r: httpx.Response(401)))
        with self.assertRaises(ContentUploadError):
            upload_content('标题', '正文', '', [self.path], url='http://example.com', key='secret')
        with self.assertRaisesRegex(ContentUploadError, '尚未配置'):
            upload_content('标题', '正文', '', [self.path], key='')

if __name__ == '__main__':
    unittest.main()
