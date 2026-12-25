import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from check_search_console_readiness import (SITE, CUSTOM_SITE, ROBOTS, audit, fetch, legacy_redirect_result,
    page_result, public_url, sitemap_urls, simple_robots_issues, PublicRedirects)


class ReadinessTests(unittest.TestCase):
    def test_public_directory_canonicals(self):
        for url in (SITE, SITE + 'merge/', SITE + 'tools/convert/'):
            self.assertEqual(public_url(url), url)

    def test_rejects_private_state_and_outside_property(self):
        for url in ('https://example.com/', SITE + '?file=private', SITE + '#document',
                    SITE + '../', SITE + '%2e%2e/', SITE + 'merge', SITE + '404.html'):
            with self.subTest(url=url), self.assertRaises(ValueError):
                public_url(url)

    def test_redirect_guard_rejects_external_before_network(self):
        for location in ('https://example.com/', SITE, CUSTOM_SITE):
            self.assertIsNone(PublicRedirects().redirect_request(None, None, 302, '', {}, location))

    def test_200_is_not_enough_without_one_correct_canonical(self):
        for html in ('<head></head>', f'<head><link rel="canonical" href="{SITE}merge/"></head>',
                     f'<head><link rel="canonical" href="{SITE}"><link rel="canonical" href="{SITE}"></head>'):
            self.assertTrue(page_result(SITE, html)['issues'])

    def test_noindex_meta_and_headers_fail(self):
        head = f'<head><link rel="canonical" href="{SITE}">'
        self.assertTrue(page_result(SITE, head + '<meta name="googlebot" content="noindex"></head>')['issues'])
        self.assertTrue(page_result(SITE, head + '</head>', x_robots='googlebot: noindex')['issues'])
        self.assertTrue(page_result(SITE, head + '<meta name="robots" content="none"></head>')['issues'])
        self.assertFalse(page_result(SITE, head + '<meta name="robots" content="index,follow"></head>')['issues'])

    def test_implicit_head_metadata_and_body_exclusion(self):
        html = f'<html><link rel="canonical" href="{SITE}"><meta name="robots" content="noindex"><body></body></html>'
        self.assertIn('HTML/header prevents indexing', page_result(SITE, html)['issues'])
        html = f'<head><link rel="canonical" href="{SITE}"></head><body><link rel="canonical" href="https://example.com/"></body>'
        self.assertFalse(page_result(SITE, html)['issues'])

    def test_sitemap_rejects_duplicates_and_private_urls(self):
        def xml(urls):
            return '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + ''.join(f'<url><loc>{u}</loc></url>' for u in urls) + '</urlset>'
        self.assertEqual(sitemap_urls(xml([SITE])), [SITE])
        for urls in ([], [SITE, SITE], ['https://example.com/'], [SITE + '?document=private']):
            with self.assertRaises(ValueError):
                sitemap_urls(xml(urls))

    def test_explicit_custom_target_and_permanent_redirects(self):
        self.assertEqual(public_url(CUSTOM_SITE + 'de/merge/', CUSTOM_SITE), CUSTOM_SITE + 'de/merge/')
        with self.assertRaises(ValueError):
            fetch('https://example.com/', 'https://example.com/', 'https://example.com/robots.txt')
        for url in (SITE, CUSTOM_SITE + '?private=1', CUSTOM_SITE + '%2e%2e/', 'https://www.mypdfplace.de/'):
            with self.assertRaises(ValueError):
                public_url(url, CUSTOM_SITE)
        for code in (301, 308):
            self.assertFalse(legacy_redirect_result(SITE + 'de/merge/', code, CUSTOM_SITE + 'de/merge/')['issues'])
        for code, location in ((302, CUSTOM_SITE + 'de/merge/'), (301, CUSTOM_SITE),
                               (301, SITE + 'de/merge/'), (301, CUSTOM_SITE + 'de/merge/?x=y')):
            self.assertTrue(legacy_redirect_result(SITE + 'de/merge/', code, location)['issues'])

    def test_complex_robots_requires_manual_review(self):
        base = 'User-agent: *\nAllow: /\n'
        sitemap = 'Sitemap: ' + CUSTOM_SITE + 'sitemap.xml\n'
        self.assertFalse(simple_robots_issues(base + sitemap, CUSTOM_SITE, 'custom'))
        for extra in ('User-agent: Googlebot\nDisallow: /\n', 'Disallow: /merge/\n',
                      'Disallow: /*.pdf$\n', 'Allow: /merge/*\n', 'Crawl-delay: 5\n',
                      'User-agent: *\nAllow: /\n', 'Sitemap: ' + SITE + 'sitemap.xml\n'):
            self.assertTrue(simple_robots_issues(base + extra + sitemap, CUSTOM_SITE, 'custom'))
        self.assertTrue(simple_robots_issues(base, CUSTOM_SITE, 'custom'))
        self.assertFalse(simple_robots_issues(base, SITE, 'legacy'))


    def test_custom_build_and_separate_live_migration_receipt(self):
        with TemporaryDirectory() as directory:
            dist = Path(directory)
            (dist / 'merge').mkdir()
            routes = [CUSTOM_SITE, CUSTOM_SITE + 'merge/']
            xml = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + ''.join(
                f'<url><loc>{url}</loc></url>' for url in routes) + '</urlset>'
            (dist / 'sitemap.xml').write_text(xml)
            robots = 'User-agent: *\nAllow: /\nSitemap: ' + CUSTOM_SITE + 'sitemap.xml\n'
            (dist / 'robots.txt').write_text(robots)
            def html(url):
                return f'<head><link rel="canonical" href="{url}"></head>'
            for path, url in zip((dist, dist / 'merge'), routes):
                (path / 'index.html').write_text(html(url))
            def fetch(url, site, robots_url):
                if site == SITE:
                    return 301, url, {'Location': CUSTOM_SITE + url[len(SITE):]}, ''
                if url == robots_url:
                    return 200, url, {}, robots
                if url == CUSTOM_SITE + 'sitemap.xml':
                    return 200, url, {}, xml
                return 200, url, {}, html(url)
            with self.assertRaises(ValueError):
                audit(dist, target='legacy')
            self.assertTrue(audit(dist, target='custom')['passed'])
            with self.assertRaises(ValueError):
                audit(dist, target='custom', check_legacy_redirects=True)
            with patch('check_search_console_readiness.fetch', side_effect=fetch):
                report = audit(dist, True, 'custom', True)
                self.assertTrue(report['passed'])
                self.assertEqual(len(report['legacyRedirects']), 2)
                self.assertTrue(all('pending' in value for value in report['searchConsole'].values()))
                robots = 'User-agent: *\nDisallow: /merge/\nSitemap: ' + CUSTOM_SITE + 'sitemap.xml\n'
                report = audit(dist, True, 'custom', True)
                self.assertFalse(report['passed'])
                self.assertTrue(report['originRobots']['issues'])
            for invalid in ('Sitemap: ' + SITE + 'sitemap.xml', robots,
                            'Sitemap: ' + CUSTOM_SITE + 'sitemap.xml\nSitemap: ' + SITE + 'sitemap.xml'):
                (dist / 'robots.txt').write_text(invalid)
                self.assertFalse(audit(dist, target='custom')['passed'])


if __name__ == '__main__':
    unittest.main()
