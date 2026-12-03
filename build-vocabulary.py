"""Build the browser lookup from KyleBing's sentence/正序 JSONL files."""

import argparse
import json
import re
from pathlib import Path

BOOKS = (
    '人教小学三年级', '人教小学四年级', '人教小学五年级', '人教小学六年级',
    '初中', '高中', '四级', '六级',
)

# Prefer the everyday sense when the source orders another sense first.
REVIEWED = {
    'address': ('əˈdres', '地址'),
    'apple': ('ˈæpəl', '苹果'),
    'bag': ('bæɡ', '包'),
    'book': ('bʊk', '书'),
    'can': ('kæn', '能；可以'),
    'close': ('kləʊz', '关闭'),
    'desert': ('ˈdezət', '沙漠'),
    'environment': ('ɪnˈvaɪrənmənt', '环境'),
    'fly': ('flaɪ', '飞；苍蝇'),
    'it': ('ɪt', '它'),
    'like': ('laɪk', '喜欢；像'),
    'match': ('mætʃ', '比赛；匹配'),
    'may': ('meɪ', '可能；可以'),
    'May': ('meɪ', '五月'),
    'piece': ('piːs', '块；片'),
    'pink': ('pɪŋk', '粉红色；粉红色的'),
    'pity': ('ˈpɪti', '遗憾；同情'),
    'plan': ('plæn', '计划；打算'),
    'plant': ('plɑːnt', '植物；种植'),
    'plastic': ('ˈplæstɪk', '塑料'),
    'please': ('pliːz', '请；取悦'),
    'polar': ('ˈpəʊlə', '极地的'),
    'pool': ('puːl', '水池；游泳池'),
    'present': ('ˈprezənt', '礼物；现在的'),
    'rainforest': ('ˈreɪnfɒrɪst', '热带雨林'),
    'read': ('riːd', '阅读'),
    'record': ('rɪˈkɔːd', '记录'),
    'ruler': ('ˈruːlə', '尺子'),
    'season': ('ˈsiːzən', '季节'),
    'separate': ('ˈsepəreɪt', '分开；使分离'),
    'substantial': ('səbˈstænʃəl', '大量的'),
    'tear': ('teə', '撕开；撕破'),
    'temperate': ('ˈtempərət', '温带的；温和的'),
    'thank': ('θæŋk', '感谢'),
    'tropical': ('ˈtrɒpɪkəl', '热带的'),
}

# Fill missing UK pronunciations for identifiable headwords and abbreviations.
# References: Cambridge Dictionary and open-dict-data/ipa-dict (en_UK).
UK_IPA_FALLBACK = {
    'a.m.': 'ˌeɪˈem',
    'adjustable': 'əˈdʒʌstəbəl',
    'aids': 'eɪdz',
    'ampere': 'ˈæmpeə',
    'aural': 'ˈɔːrəl',
    'australian': 'ɒˈstreɪliən',
    'ballpoint': 'ˈbɔːlpɔɪnt',
    'battleground': 'ˈbætəlɡraʊnd',
    'birdcage': 'ˈbɜːdkeɪdʒ',
    'brittle': 'ˈbrɪtəl',
    'buddhist': 'ˈbʊdɪst',
    'cd': 'ˌsiːˈdiː',
    'chairwoman': 'ˈtʃeəwʊmən',
    'commonsense': 'ˌkɒmənˈsens',
    'complicate': 'ˈkɒmplɪkeɪt',
    'darkness': 'ˈdɑːknəs',
    'dishonour': 'dɪsˈɒnə',
    'errand': 'ˈerənd',
    'experimentally': 'ɪkˌsperɪˈmentəli',
    'fighter': 'ˈfaɪtə',
    'founding': 'ˈfaʊndɪŋ',
    'gps': 'ˌdʒiːpiːˈes',
    'greece': 'ɡriːs',
    'handtruck': 'ˈhændtrʌk',
    'hibernation': 'ˌhaɪbəˈneɪʃən',
    'ice-skate': 'ˈaɪsskeɪt',
    'islam': 'ˈɪzlɑːm',
    'lately': 'ˈleɪtli',
    'laughed': 'lɑːft',
    'mediterranean': 'ˌmedɪtəˈreɪniən',
    'mister': 'ˈmɪstə',
    'mrs': 'ˈmɪsɪz',
    'ms': 'məz',
    'needless': 'ˈniːdləs',
    'noisily': 'ˈnɔɪzɪli',
    'occasionally': 'əˈkeɪʒənəli',
    'organiser': 'ˈɔːɡənaɪzə',
    'p.m.': 'ˌpiːˈem',
    'pedlar': 'ˈpedlə',
    'ping-pong': 'ˈpɪŋpɒŋ',
    'regenerate': 'rɪˈdʒenəreɪt',
    'repairs': 'rɪˈpeəz',
    'reptile': 'ˈreptaɪl',
    'rsvp': 'ˌɑːresviːˈpiː',
    'salesgirl': 'ˈseɪlzɡɜːl',
    'saturn': 'ˈsætən',
    'sensitivity': 'ˌsensəˈtɪvəti',
    'shanghai': 'ˌʃæŋˈhaɪ',
    'shipbuilding': 'ˈʃɪpbɪldɪŋ',
    'shorter': 'ˈʃɔːtə',
    'siren': 'ˈsaɪərən',
    'skillfully': 'ˈskɪlfəli',
    'softness': 'ˈsɒftnəs',
    'stayed': 'steɪd',
    'sweetness': 'ˈswiːtnəs',
    'twenty-first': 'ˌtwentiˈfɜːst',
    'twenty-third': 'ˌtwentiˈθɜːd',
    'uk': 'ˌjuːˈkeɪ',
    'usa': 'ˌjuːesˈeɪ',
    'walkman': 'ˈwɔːkmən',
    'watchful': 'ˈwɒtʃfəl',
    'westerner': 'ˈwestənə',
    'windbreaker': 'ˈwɪndbreɪkə',
    'workpiece': 'ˈwɜːkpiːs',
    'xerox': 'ˈzɪərɒks',
}


def brief_meaning(translations):
    for entry in translations:
        text = entry.get('translation', '')
        for sense in re.split(r'[；;，、,。\n]', text):
            sense = re.sub(r'\s+', '', sense).strip()
            # A marked specialist or slang sense should not become the printed default.
            if sense.startswith(('[', '【', '〔', '（俚', '（古', '（罕', '（方')):
                continue
            if 0 < len(sense) <= 14 and re.search(r'[\u3400-\u9fff]', sense):
                return sense
    return ''


def pronunciation(entry):
    for form in re.split(r'[;；]', entry.get('uk') or ''):
        form = form.strip().strip('/[]').replace("'", 'ˈ')
        if form and len(form) <= 50 and not re.search(r'[0-9\u3400-\u9fff]', form):
            return re.sub(r'(?<=[aeiouɑɒæəɜɛɪɔʊʌɐɚɝɨʉ]):', 'ː', form)
    return ''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Directory with the JSONL files and upstream LICENSE')
    args = parser.parse_args()
    output = Path(__file__).resolve().parent / 'dist' / 'vocabulary'
    entries = {}
    for book in BOOKS:
        count = 0
        with (args.source / (book + '.jsonl')).open(encoding='utf-8') as source:
            for line in source:
                row = json.loads(line)
                word = ' '.join(row['word'].lower().replace('’', "'").split())
                if not word:
                    continue
                ipa, meaning = entries.get(word, ('', ''))
                entries[word] = (ipa or pronunciation(row), meaning or brief_meaning(row.get('translations', [])))
                count += 1
        print(f'{book}: {count}')
    for word, fallback in UK_IPA_FALLBACK.items():
        if word in entries and not entries[word][0]:
            entries[word] = (fallback, entries[word][1])
    entries.update(REVIEWED)
    entries = {word: notes for word, notes in entries.items() if any(notes)}
    output.mkdir(parents=True, exist_ok=True)
    (output / 'words.js').write_text(
        '// Data adapted from KyleBing/english-vocabulary. See LICENSE.txt.\n'
        'globalThis.copybookVocabulary = ' +
        json.dumps(sorted(entries.items()), ensure_ascii=False, separators=(',', ':')) + ';\n',
        encoding='utf-8',
    )
    (output / 'LICENSE.txt').write_bytes((args.source / 'LICENSE').read_bytes())
    print(f'{len(entries)} unique entries; {sum(bool(i) for i, _ in entries.values())} with UK IPA')


if __name__ == '__main__':
    main()
