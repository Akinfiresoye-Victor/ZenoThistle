from zeno.desktop_api import _extract_web_urls


def test_web_url_extraction_ignores_messages_without_a_domain():
    assert _extract_web_urls("Explain quadratic equations and show the formula.") == []


def test_web_url_extraction_finds_user_supplied_urls_and_strips_sentence_punctuation():
    assert _extract_web_urls("Summarize https://example.com/docs, then compare with www.example.org.") == [
        "https://example.com/docs",
        "www.example.org",
    ]
