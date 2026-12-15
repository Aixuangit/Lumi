import concurrent.futures
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from lumi.content_upload import ContentUploadError
from lumi.content_upload_store import ContentUploadStore, AlreadyUploaded


class UploadStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / 'uploads.sqlite3'
        self.store = ContentUploadStore(self.path)

    def tearDown(self):
        self.temp.cleanup()

    def test_receipt_survives_restart_and_rejects_changed_content(self):
        send = Mock(return_value={'id': 'one', 'duplicate': False})
        self.store.upload('project', send)
        restarted = ContentUploadStore(self.path)
        self.assertEqual(restarted.projects(), {'project'})
        with self.assertRaises(AlreadyUploaded):
            restarted.upload('project', send)
        self.assertEqual(send.call_count, 1)
        restarted.upload('new-project', send)
        self.assertEqual(send.call_count, 2)

    def test_concurrent_requests_only_send_once(self):
        send = Mock(return_value={'id': 'one'})
        def attempt(_):
            try:
                self.store.upload('project', send)
                return True
            except AlreadyUploaded:
                return False
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(attempt, range(4)))
        self.assertEqual(sum(results), 1)
        self.assertEqual(send.call_count, 1)

    def test_failed_upload_does_not_lock_project_and_duplicate_is_recorded(self):
        with self.assertRaises(ContentUploadError):
            self.store.upload('project', Mock(side_effect=ContentUploadError('timeout')))
        self.assertEqual(self.store.projects(), set())
        self.store.upload('project', lambda: {'id': 'one', 'duplicate': True})
        with self.assertRaises(AlreadyUploaded):
            self.store.upload('project', Mock())

    def test_import_existing_receipt_is_idempotent(self):
        self.store.record_existing('project', {'verified': True})
        self.store.record_existing('project', {'verified': True})
        self.assertEqual(self.store.projects(), {'project'})

class UploadApiTests(unittest.TestCase):
    def test_backend_rejects_second_upload_and_marks_tree(self):
        import asyncio
        from unittest.mock import patch
        from fastapi import HTTPException
        from web import app as web
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'project').mkdir()
            image = root / 'project' / 'image.png'
            image.write_bytes(b'image')
            store = ContentUploadStore(root / 'state.sqlite3')
            workspace = Mock()
            workspace.resolve.return_value = 'brand'
            workspace.output_owner.return_value = 'brand'
            workspace.output.return_value = 'brand'
            send = Mock(return_value={'id': 'one', 'duplicate': False, 'status': 'available'})
            with patch.object(web, 'OUTPUTS_DIR', root), patch.object(web, 'BRAND_WORKSPACE', workspace), patch.object(web, '_content_upload_store', return_value=store), patch('lumi.content_upload.upload_content', send), patch.object(web, '_brand_env', return_value={}), patch.object(web, 'get_output_tree', return_value=[{'path':'project', 'children':[{'path':'project/image.png'}]}]):
                request = web.ContentCenterUploadRequest(title='original', media=['project/image.png'], source={'projectPath':'project'}, category='starter')
                asyncio.run(web.api_content_center_upload(request))
                self.assertEqual(send.call_args.kwargs['category'], 'starter')
                request.category = 'daily'
                request.title = 'edited after upload'
                with self.assertRaises(HTTPException) as error:
                    asyncio.run(web.api_content_center_upload(request))
                self.assertEqual(error.exception.status_code, 409)
                self.assertEqual(send.call_count, 1)
                tree = web.api_outputs()
                self.assertTrue(tree[0]['contentCenterUploaded'])
                self.assertTrue(tree[0]['children'][0]['contentCenterUploaded'])
                request.source = {'projectPath':'../outside'}
                with self.assertRaises(HTTPException) as error:
                    asyncio.run(web.api_content_center_upload(request))
                self.assertEqual(error.exception.status_code, 403)


    def test_upload_request_category_validation_and_legacy_default(self):
        from pydantic import ValidationError
        from web.app import ContentCenterUploadRequest
        payload = dict(title='title', media=[], source={'projectPath': 'project'})
        self.assertEqual(ContentCenterUploadRequest(**payload).category, 'daily')
        for category in ('starter', 'daily'):
            self.assertEqual(ContentCenterUploadRequest(**payload, category=category).category, category)
        for category in ('', 'other', None):
            with self.assertRaises(ValidationError):
                ContentCenterUploadRequest(**payload, category=category)
