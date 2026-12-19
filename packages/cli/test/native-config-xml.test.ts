import assert from 'node:assert/strict';

import {
  decodeXmlText,
  readAndroidApplicationMetaData,
  readAndroidManifestApplication,
  readPlistRootDictionary,
  readPlistRootEntry,
  readXmlDocument,
} from '../src/native-config-xml.js';

// Elements, attributes and text, with the offsets of the tags in the source.
{
  const source = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<!-- <root> in a comment -->',
    '<!DOCTYPE root [ <!ENTITY note "a > b"> ]>',
    '<root xmlns:a="urn:a" a:label = \'x > y &amp; "z"\'>',
    '  <empty a:flag="1"/>',
    '  <!-- <skipped/> -->',
    '  <item>one &lt; two<![CDATA[ <raw> ]]>&#65;&#x42;&unknown;</item>',
    '  <item\n    a:name="second"\n  >  </item >',
    '</root>',
    'trailing text <',
  ].join('\n');
  const root = readXmlDocument(source);
  assert.ok(root !== undefined);
  assert.equal(root.name, 'root');
  assert.deepEqual(
    [...root.attributes],
    [
      ['xmlns:a', 'urn:a'],
      ['a:label', 'x > y & "z"'],
    ],
  );
  assert.deepEqual(
    root.children.map((child) => child.name),
    ['empty', 'item', 'item'],
  );
  const [empty, first, second] = root.children;
  assert.ok(empty !== undefined && first !== undefined && second !== undefined);
  assert.equal(empty.selfClosing, true);
  assert.equal(source.slice(empty.start, empty.end), '<empty a:flag="1"/>');
  assert.equal(empty.contentStart, empty.end);
  assert.equal(empty.contentEnd, empty.end);
  assert.equal(first.text, 'one < two <raw> AB&unknown;');
  assert.equal(
    source.slice(first.start, first.end),
    '<item>one &lt; two<![CDATA[ <raw> ]]>&#65;&#x42;&unknown;</item>',
  );
  assert.equal(
    source.slice(first.contentStart, first.contentEnd),
    'one &lt; two<![CDATA[ <raw> ]]>&#65;&#x42;&unknown;',
  );
  assert.equal(second.attributes.get('a:name'), 'second');
  assert.equal(source.slice(second.contentEnd, second.end), '</item >');
  assert.equal(source.slice(root.contentEnd, root.end), '</root>');
  assert.equal(source.slice(root.start, root.start + 5), '<root');
  // The comment and the skipped element are not children, and their text is not the root's.
  assert.ok(!root.text.includes('skipped'));

  assert.equal(readXmlDocument('<a/>')?.name, 'a');
  assert.equal(readXmlDocument('\uFEFF  <a></a>')?.name, 'a');
  assert.equal(
    decodeXmlText('&amp;&lt;&gt;&quot;&apos;&#0;&#x110000;&nbsp;'),
    '&<>"\'&#0;&#x110000;&nbsp;',
  );
}

// A document the reader cannot follow is reported, not guessed at.
for (const source of [
  '',
  'plain text',
  '<!-- only a comment -->',
  '<a>',
  '<a></b>',
  '<a><b></a></b>',
  '<a><b></a>',
  '<a b="1" b="2"/>',
  '<a b=1/>',
  '<a b="1/>',
  '<a b/>',
  '<a b="1"c="2"/>',
  '<a><!-- unterminated </a>',
  '<a><![CDATA[ unterminated </a>',
  '<?xml unterminated <a/>',
  '<!DOCTYPE a [ <a/>',
  '<a><!ELEMENT b></a>',
  '< a/>',
  '</a>',
  '<![CDATA[x]]><a/>',
]) {
  assert.equal(readXmlDocument(source), undefined, source);
}

// The Android manifest's application element and its own meta-data.
{
  const manifest = [
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '  <application android:label="@string/app">',
    '    <activity android:name=".Main">',
    '      <meta-data android:name="flag" android:value="activity" />',
    '    </activity>',
    '    <!-- <meta-data android:name="flag" android:value="comment" /> -->',
    '    <meta-data android:value="application" android:name="flag" />',
    '    <meta-data android:name="resource" android:resource="@xml/paths" />',
    '  </application>',
    '</manifest>',
  ].join('\n');
  const application = readAndroidManifestApplication(manifest);
  assert.ok(application !== undefined && application !== 'unknown');
  assert.equal(manifest.slice(application.contentEnd, application.end), '</application>');
  assert.deepEqual(readAndroidApplicationMetaData(manifest, 'flag'), {
    state: 'set',
    value: 'application',
  });
  assert.deepEqual(readAndroidApplicationMetaData(manifest, 'resource'), {
    state: 'set',
    value: '',
  });
  assert.deepEqual(readAndroidApplicationMetaData(manifest, 'other'), { state: 'unset' });
  assert.equal(readAndroidManifestApplication('<manifest />'), undefined);
  assert.deepEqual(readAndroidApplicationMetaData('<manifest />', 'flag'), { state: 'unset' });
  assert.equal(readAndroidManifestApplication('<resources />'), 'unknown');
  assert.equal(
    readAndroidManifestApplication('<manifest><application/><application/></manifest>'),
    'unknown',
  );
  assert.deepEqual(readAndroidApplicationMetaData('<manifest><application>', 'flag'), {
    state: 'unknown',
  });
}

// The root dictionary of a property list.
{
  const plist = '<plist version="1.0"><dict><key>A</key><dict><key>B</key><true/></dict><key>B</key><false/></dict></plist>';
  assert.equal(readPlistRootDictionary(plist)?.children.length, 4);
  const entry = readPlistRootEntry(plist, 'B');
  assert.ok(entry.state === 'set');
  assert.equal(plist.slice(entry.value.start, entry.value.end), '<false/>');
  assert.deepEqual(readPlistRootEntry(plist, 'C'), { state: 'unset' });
  assert.equal(readPlistRootDictionary('<dict><key>A</key><true/></dict>')?.name, 'dict');
  assert.equal(readPlistRootDictionary('<plist><array/></plist>'), undefined);
  assert.equal(readPlistRootDictionary('<plist><dict/><dict/></plist>'), undefined);
  assert.deepEqual(readPlistRootEntry('<plist><dict/></plist>', 'A'), { state: 'unset' });
  assert.deepEqual(readPlistRootEntry('<plist><dict><key>A</key></dict></plist>', 'A'), {
    state: 'unknown',
  });
  assert.deepEqual(readPlistRootEntry('<plist><dict><true/><key>A</key></dict></plist>', 'A'), {
    state: 'unknown',
  });
}

console.info('Native config XML reader passed.');
