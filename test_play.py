from playwright.sync_api import sync_playwright

def test_health_check():
    with sync_playwright() as p:
        api = p.request.new_context(base_url="http://127.0.0.1:8000")
        res = api.get("/docs")
        print("\nDocs status:", res.status)
        assert res.status == 200