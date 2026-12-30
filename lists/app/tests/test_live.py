"""Live updates: the change counter pages poll, and saves that would overwrite others."""


def test_changes_moves_on_writes_only(client):
    def version():
        return client.get("/api/changes").json()["version"]

    before = version()
    client.get("/api/lists/")
    assert version() == before
    item_list = client.post("/api/lists/", json={"name": "L"}).json()
    after = version()
    assert after != before
    client.patch(f"/api/lists/{item_list['id']}", json={"name": "M"})
    assert version() != after


def test_note_save_based_on_old_text_is_refused(client):
    note = client.post("/api/notes/", json={"title": "N", "body": "a"}).json()
    url = f"/api/notes/{note['id']}"
    ok = client.patch(url, json={"body": "ab", "base_body": "a"})
    assert ok.status_code == 200 and ok.json()["body"] == "ab"
    assert client.patch(url, json={"body": "ac", "base_body": "a"}).status_code == 409
    assert client.get(url).json()["body"] == "ab"
    assert client.patch(url, json={"body": "plain"}).json()["body"] == "plain"
