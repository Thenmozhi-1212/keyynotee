from playwright.sync_api import sync_playwright

BASE_URL = "http://127.0.0.1:8000"


def test_keynote_api_flow():
    with sync_playwright() as p:
        api = p.request.new_context(base_url=BASE_URL)

        # 1. Health check
        health = api.get("/health")
        assert health.status == 200
        print("Health:", health.status)

        # 2. Login
        login_res = api.post(
            "/api/v1/auth/login",
            data={
                "password": "keynote-demo-2026",
                "device_label": "playwright-test",
            },
        )
        print("Login status:", login_res.status)
        assert login_res.status in (200, 204)

        # 3. Current session check
        me_res = api.get("/api/v1/auth/me")
        print("Me status:", me_res.status)
        assert me_res.status == 200

        # 4. Event settings check
        settings_res = api.get("/api/v1/event-settings")
        print("Settings status:", settings_res.status)
        assert settings_res.status == 200

        # 5. Guests list check
        guests_res = api.get("/api/v1/guests")
        print("Guests status:", guests_res.status)
        assert guests_res.status == 200

        # 6. Logout check
        logout_res = api.post("/api/v1/auth/logout")
        print("Logout status:", logout_res.status)
        assert logout_res.status in (200, 204)

        api.dispose()