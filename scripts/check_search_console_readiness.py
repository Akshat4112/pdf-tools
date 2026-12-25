"""PT-SEO-008: public crawl prerequisites only, never Google index/ownership status.

Run from the repository root after building app. --live issues GETs only to
exact approved target canonicals and origin robots.txt; no credentials.
Redirects are observed separately without following them.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import xml.etree.ElementTree as ET

SITE = 'https://akshat4112.github.io/pdf-tools/'
CUSTOM_SITE = 'https://mypdfplace.de/'
ROBOTS = 'https://akshat4112.github.io/robots.txt'
TARGETS = {'legacy': (SITE, ROBOTS), 'custom': (CUSTOM_SITE, CUSTOM_SITE + 'robots.txt')}


def public_url(url, site=SITE):
    """Reject cross-site, query, fragment, encoded, dot and non-directory URLs."""
    parsed = urlsplit(url)
    if not url.startswith(site) or parsed.query or parsed.fragment:
        raise ValueError('Expected an exact public PDF Tools canonical')
    suffix = url[len(site):]
    if suffix and not re.fullmatch(r'(?:[a-z0-9]+(?:-[a-z0-9]+)*/)+', suffix):
        raise ValueError('Expected a canonical public route with a trailing slash')
    return url


class Head(HTMLParser):
    def __init__(self):
        super().__init__()
        # HTML permits an omitted <head>; metadata before <body> is still head data.
        self.in_head = True
        self.canonicals = []
        self.robots = []

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == 'head':
            self.in_head = True
        if tag == 'body':
            self.in_head = False
        if not self.in_head:
            return
        if tag == 'link' and 'canonical' in attrs.get('rel', '').lower().split():
            self.canonicals.append(attrs.get('href', ''))
        if tag == 'meta' and attrs.get('name', '').lower() in ('robots', 'googlebot'):
            self.robots.append(attrs.get('content', ''))

    def handle_endtag(self, tag):
        if tag == 'head':
            self.in_head = False


def page_result(url, html, status=200, final_url=None, x_robots=''):
    head = Head()
    head.feed(html)
    directives = head.robots + [x_robots]
    blocked = any(re.search(r'\b(?:noindex|none)\b', value, re.I) for value in directives)
    issues = []
    if status != 200:
        issues.append(f'HTTP {status}')
    if final_url and final_url != url:
        issues.append('Canonical request redirected')
    if head.canonicals != [url]:
        issues.append('Expected exactly one self-referencing HTML canonical')
    if blocked:
        issues.append('HTML/header prevents indexing')
    return {'url': url, 'httpStatus': status, 'finalUrl': final_url or url,
            'declaredCanonicals': head.canonicals, 'robotsDirectives': directives,
            'issues': issues}


class PublicRedirects(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, newurl):
        # Never follow: canonical and redirect audit are separate public observations.
        return None


def fetch(url, site=SITE, robots=ROBOTS):
    if (site, robots) not in TARGETS.values():
        raise ValueError('Expected an approved audit target')
    if url not in (robots, site + 'sitemap.xml'):
        public_url(url, site)
    request = Request(url, headers={'User-Agent': 'PDF-Tools-public-readiness/1.0'})
    try:
        response = build_opener(PublicRedirects).open(request, timeout=20)
    except HTTPError as error:
        response = error
    with response:
        # All expected pages are small. Bound body reads; do not retain arbitrary payloads.
        data = response.read(2_000_001)
        if len(data) > 2_000_000:
            raise ValueError('Public response exceeded audit limit')
        return response.status, response.url, response.headers, data.decode('utf-8')


def sitemap_urls(xml, site=SITE):
    root = ET.fromstring(xml)
    if root.tag != '{http://www.sitemaps.org/schemas/sitemap/0.9}urlset':
        raise ValueError('Expected sitemap urlset')
    urls = [public_url(node.text or '', site) for node in root.findall('{*}url/{*}loc')]
    if not urls or len(urls) != len(set(urls)):
        raise ValueError('Empty or duplicate sitemap URLs')
    return urls


def legacy_redirect_result(url, status, location):
    expected = CUSTOM_SITE + public_url(url, SITE)[len(SITE):]
    issues = []
    if status not in (301, 308):
        issues.append('Expected permanent redirect (301 or 308)')
    if location != expected:
        issues.append('Expected exact corresponding custom-domain route')
    return {'url': url, 'httpStatus': status, 'location': location,
            'expectedLocation': expected, 'issues': issues}


def simple_robots_issues(text, site, target):
    """Recognize the generated allow-all policy; do not model Google's parser."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    expected = ['User-agent: *', 'Allow: /', 'Sitemap: ' + site + 'sitemap.xml']
    if lines == expected or (target == 'legacy' and lines == expected[:2]):
        return []
    return ['Robots policy differs from the supported simple allow-all layout; manual review required']


def audit(dist, live=False, target='legacy', check_legacy_redirects=False):
    site, robots = TARGETS[target]
    if check_legacy_redirects and (not live or target != 'custom'):
        raise ValueError('Legacy redirect observations require a live custom-domain audit')
    urls = sitemap_urls((dist / 'sitemap.xml').read_text(), site)
    local = []
    expected = set()
    for file in dist.rglob('index.html'):
        relative = file.relative_to(dist).as_posix()
        url = site + relative.removesuffix('index.html')
        result = page_result(url, file.read_text())
        if not any('prevents indexing' in issue for issue in result['issues']):
            expected.add(public_url(url, site))
    if set(urls) != expected:
        raise ValueError('Sitemap does not match the built indexable entry pages')
    for url in urls:
        path = dist / url[len(site):] / 'index.html'
        local.append(page_result(url, path.read_text()))
    report = {'observedAtUtc': datetime.now(timezone.utc).isoformat(), 'target': target, 'property': site,
              'sitemap': site + 'sitemap.xml', 'localPages': local,
              'searchConsole': {'ownership': 'pending owner-account readback',
                                'sitemapSubmission': 'pending owner-account readback',
                                'urlInspection': 'pending owner-account readback'},
              'note': 'HTTP, declared canonicals and the recognized simple robots layout are public prerequisites, not proof of Google crawling, indexing or Google-selected canonicals.'}
    if target == 'custom':
        text = (dist / 'robots.txt').read_text() if (dist / 'robots.txt').is_file() else ''
        report['localRobotsIssues'] = simple_robots_issues(text, site, target)
    if live:
        status, final_url, _, xml = fetch(site + 'sitemap.xml', site, robots)
        if status != 200 or final_url != site + 'sitemap.xml' or set(sitemap_urls(xml, site)) != set(urls):
            raise ValueError('Deployed sitemap differs from the built public inventory')
        robot_status, robot_final, _, text = fetch(robots, site, robots)
        if robot_status not in (200, 404) or robot_final != robots:
            raise ValueError(f'Origin robots HTTP {robot_status}: requires manual review')
        def inspect(url):
            status, final, headers, html = fetch(url, site, robots)
            result = page_result(url, html, status, final, headers.get('X-Robots-Tag', ''))
            return result
        with ThreadPoolExecutor(max_workers=4) as pool:
            report['livePages'] = list(pool.map(inspect, urls))
        report['originRobots'] = {'url': robots, 'httpStatus': robot_status,
                                 'note': ('The /pdf-tools/robots.txt file does not govern this shared origin.'
                                          if target == 'legacy' else 'The dedicated origin controls this site.')}
        report['originRobots']['issues'] = (simple_robots_issues(text, site, target) if robot_status == 200
                                           else ['Origin robots unavailable; manual review required'])
        report['originRobots']['note'] += ' Recognizes only the simple generated allow-all layout, not Google crawl permission.'
        if check_legacy_redirects:
            def inspect_legacy(url):
                legacy = SITE + url[len(site):]
                status, _, headers, _ = fetch(legacy, SITE, ROBOTS)
                return legacy_redirect_result(legacy, status, headers.get('Location', ''))
            with ThreadPoolExecutor(max_workers=4) as pool:
                report['legacyRedirects'] = list(pool.map(inspect_legacy, urls))
    report['passed'] = (not any(page['issues'] for key in ('localPages', 'livePages', 'legacyRedirects')
                                for page in report.get(key, []))
                        and not report.get('originRobots', {}).get('issues')
                        and not report.get('localRobotsIssues'))
    return report


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--dist', type=Path, default=Path('app/dist'))
    args.add_argument('--target', choices=TARGETS, required=True)
    args.add_argument('--live', action='store_true')
    args.add_argument('--check-legacy-redirects', action='store_true')
    args.add_argument('--output', type=Path)
    options = args.parse_args()
    report = audit(options.dist, options.live, options.target, options.check_legacy_redirects)
    if options.output:
        options.output.parent.mkdir(parents=True, exist_ok=True)
        options.output.write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({'passed': report['passed'], 'localPages': len(report['localPages']),
                      'livePages': len(report.get('livePages', [])),
                      'legacyRedirects': len(report.get('legacyRedirects', [])),
                      'searchConsole': report['searchConsole']}, indent=2))
    raise SystemExit(0 if report['passed'] else 1)
