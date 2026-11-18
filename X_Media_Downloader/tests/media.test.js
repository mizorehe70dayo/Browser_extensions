const test = require('node:test');
const assert = require('node:assert/strict');
const media = require('../media.js');
const mp4 = (name = 'high', size = '1280x720') => `https://video.twimg.com/ext_tw_video/42/pu/vid/avc1/${size}/${name}.mp4?tag=12`;
const video = (type = 'video') => ({ type, video_info: { variants: [
    { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/ext_tw_video/42/pl/a.m3u8' },
    { content_type: 'video/mp4', bitrate: 256000, url: mp4('low', '320x180') },
    { content_type: 'video/mp4', bitrate: 2176000, url: mp4() }
] } });
const photo = { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/photo.jpg' };
const tweet = (tweetId, items) => ({ rest_id: tweetId, legacy: { id_str: tweetId, extended_entities: { media: items } } });

test('selects highest bitrate full MP4 and uses dimensions to break ties', () => {
    assert.equal(media.bestVideo(video().video_info.variants), mp4());
    assert.equal(media.bestVideo([{ url: mp4('low', '320x180') }, { url: mp4() }]), mp4());
});

test('GIF without bitrate remains an MP4 with gif naming metadata', () => {
    const item = { type: 'animated_gif', video_info: { variants: [{ content_type: 'video/mp4', url: mp4() }] } };
    const result = media.describeTweet(tweet('123', [item]));
    assert.equal(result.complete, true);
    assert.deepEqual(result.tasks[0], { url: mp4(), ext: 'mp4', mediaType: 'gif', index: 1 });
});

test('keeps mixed-media order and selects every video independently', () => {
    const result = media.describeTweet(tweet('123', [photo, video(), video('animated_gif')]));
    assert.equal(result.complete, true);
    assert.deepEqual(result.tasks.map(t => [t.mediaType, t.ext, t.index]), [['img', 'jpg', 1], ['video', 'mp4', 2], ['gif', 'mp4', 3]]);
    assert.equal(result.tasks[0].url, 'https://pbs.twimg.com/media/photo.jpg?name=orig');
});

test('handles new media_entities2 format, visibility wrappers, retweets and quote IDs', () => {
    const quoted = tweet('456', [video()]);
    const fresh = { rest_id: '123', media_entities2: [photo, video()], quoted_status_result: { result: quoted } };
    const data = { data: { result: { __typename: 'TweetWithVisibilityResults', tweet: fresh }, retweeted_status_result: { result: tweet('789', [photo]) } } };
    const results = media.collectTweets(data);
    assert.deepEqual(results.map(t => t.tweetId).sort(), ['123', '456', '789']);
    assert.equal(results.find(t => t.tweetId === '123').tasks.length, 2);
    assert.equal(results.find(t => t.tweetId === '456').tasks.length, 1);
});

test('prefers complete records over legacy thumbnail-only duplicates', () => {
    const full = tweet('123', [photo, video()]);
    const partial = { id_str: '123', entities: { media: [photo] } };
    assert.equal(media.describeTweet(partial).complete, false);
    for (const data of [[full, partial], [partial, full]]) {
        const result = media.collectTweets(data);
        assert.equal(result.length, 1);
        assert.equal(result[0].tasks.length, 2);
        assert.equal(result[0].complete, true);
    }
});

test('incomplete video list is marked incomplete instead of saving its poster', () => {
    const result = media.describeTweet(tweet('123', [photo, { type: 'video', media_url_https: photo.media_url_https, video_info: { variants: [] } }]));
    assert.equal(result.complete, false);
    assert.equal(result.count, 2);
    assert.equal(result.tasks.length, 1);
});

test('empty authoritative media list belongs to the parent, not its quote', () => {
    const result = media.describeTweet({ rest_id: '123', media_entities2: [], quoted_status_result: { result: tweet('456', [video()]) } });
    assert.equal(result.complete, true);
    assert.equal(result.count, 0);
    assert.deepEqual(result.tasks, []);
});

test('rejects blob, HLS, segments, ranges, external and deceptive hosts', () => {
    const bad = ['blob:https://x.com/123', 'https://video.twimg.com/a.m3u8',
        'https://video.twimg.com/a/seg/0.mp4', 'https://video.twimg.com/a/segment-1.mp4',
        mp4() + '&range=1-3', mp4() + '&bytestart=1', 'http://video.twimg.com/a.mp4',
        'https://video.twimg.com.evil.test/a.mp4', 'https://evil.test/a.mp4',
        'https://user:pass@video.twimg.com/a.mp4', 'https://pbs.twimg.com/a.mp4'];
    for (const url of bad) assert.equal(media.mediaUrl(url, true), null, url);
    assert.equal(media.bestVideo(bad.map(url => ({ url, content_type: 'video/mp4' }))), null);
});

test('normalizes original images and format query without losing extension', () => {
    assert.deepEqual(media.imageTask('https://pbs.twimg.com/media/a?format=png&name=small', 2),
        { url: 'https://pbs.twimg.com/media/a?format=png&name=orig', ext: 'png', mediaType: 'img', index: 2 });
    assert.equal(media.imageTask('https://pbs.twimg.com/profile_images/a.jpg', 1), null);
});

test('validates all tasks atomically and prevents duplicate indexes or invalid URLs', () => {
    const tasks = media.describeTweet(tweet('123', [photo, video()])).tasks;
    assert.equal(media.validateTasks(tasks).length, 2);
    assert.equal(media.validateTasks([...tasks, { ...tasks[0], url: 'https://evil.test/a' }]), null);
    assert.equal(media.validateTasks([tasks[0], tasks[0]]), null);
    assert.equal(media.validateTasks([{ ...tasks[1], ext: 'exe' }]), null);
    assert.equal(media.validateTasks([{ ...tasks[1], index: 0 }]), null);
});

test('ignores malformed responses, numeric IDs and circular references safely', () => {
    assert.deepEqual(media.parsePayload('not json'), []);
    assert.equal(media.describeTweet({ rest_id: 123, media_entities2: [photo] }), null);
    const data = tweet('123', [video()]);
    data.self = data;
    assert.equal(media.collectTweets(data).length, 1);
});

