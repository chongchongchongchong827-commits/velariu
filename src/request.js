import { prepareChat } from './protocol.js';
import { Fault, sensitive } from './errors.js';

export const actors = ['本地模拟一', '本地模拟二'];
export function actingRules(c, bilingual) {
    const prefix = c.substituteParams('仅扮演 {{user}}，对方是 {{char}}。');
    if (!prefix?.includes(c.name1) || !prefix.includes(c.name2) || /\{\{/.test(prefix))
        throw new Fault('identity', '身份宏未正确展开。');
    return [
        prefix,
        '依据当前身份、世界书和已知经历，自主决定符合人物的行为。只写本次用户楼的小说正文，默认 300～400 个中文字。',
        '可以描写自己的心理、神态、动作与台词。不得替对方决定新的主动行为、台词或内心。不要生成状态栏、变量更新、工具指令、系统说明或附属内容。',
        bilingual ? '按预设使用日语台词并附中文翻译。' : '台词语言跟随当前预设，允许日语台词及中文翻译。',
    ].join('\n');
}
export function plan(c, raw, settings) {
    const directive = settings.directive?.trim();
    if (directive && (directive.length > 500 || sensitive(directive)))
        throw new Fault('config', '导演指令过长或含疑似敏感字段。');
    const rule = actingRules(c, settings.bilingual) + (directive ? '\n本轮导演指令：' + directive : '');
    if (sensitive(rule)) throw new Fault('identity', '身份内容不适合预览。');
    const final = Object.freeze([...raw, Object.freeze({ role: 'system', content: rule })]);
    if (settings.mode === 'live') return prepareChat(final, settings);
    if (settings.mode !== undefined && settings.mode !== 'mock')
        throw new Fault('config', '无法识别的请求模式。');
    // 不二次组装：定稿和接收器使用同一个序列化结果。
    return Object.freeze({
        messages: final,
        body: JSON.stringify({ model: actors[settings.actor], messages: final }),
    });
}
const opening = [
    '我没有立刻回答。指尖在袖口来回摩挲，直到布料被捻出一道细细的折痕，我才发觉自己一直在屏息。我慢慢呼出那口气，把原先想好的说辞从头过了一遍。',
    '我往旁边挪了半步，给自己留出一点余地。话到嘴边的时候，惯常的那句玩笑差点先溜出来。我咬了咬嘴唇，想起自己来这里之前做过的决定。',
];
const rest =
    '\n\n那些话听起来十分妥帖，任谁听了大概都挑不出毛病。可越是这样，我就越不愿意把它们说出口。若是连我自己都不肯承认心里究竟在担心什么，又凭什么盼着别人能够明白？\n\n我把手从袖口移开，抬起眼睛，又默默给自己鼓了鼓劲，挑了最难启齿的一句先说。\n\n“我其实有点害怕。刚才一直绕着说，是因为我还没想清楚，要是事情真的和我想的不一样，我该怎么办。”\n\n声音比预想中轻了些，好在这回没有半途改口。我停了一会儿，仔细分辨那点仍在胸口打转的不安。它还在那里，可我已经可以带着它继续往下说了。\n\n“有件事我想自己弄清楚。你可以先听我把话说完吗？”\n\n说完，我把攥紧的手指一根根松开，决定这一次给自己一点耐心。';
export async function localReceiver(body, signal, take) {
    const packet = JSON.parse(body);
    const index = actors.indexOf(packet.model);
    if (index < 0 || !Array.isArray(packet.messages)) throw new Fault('model');
    await new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const id = setTimeout(() => {
            signal.removeEventListener('abort', stop);
            resolve();
        }, 850);
        function stop() {
            clearTimeout(id);
            reject(signal.reason);
        }
        signal.addEventListener('abort', stop, { once: true });
    });
    return { text: opening[(index + take) % 2] + rest, received: JSON.stringify(packet.messages) };
}
export async function request(snapshot, signal, take, receiver = localReceiver) {
    const result = await receiver(snapshot.body, signal, take);
    signal.throwIfAborted();
    if (result?.refusal) throw new Fault('refusal', '接收器明确返回拒绝标记。');
    if (!result?.text?.trim()) throw new Fault('blank', '接收器未返回可用正文。');
    if (sensitive(result.text)) throw new Fault('unsafe', '返回内容疑似含认证信息，已丢弃。');
    if (result.received !== JSON.stringify(snapshot.messages))
        throw new Fault('unknown', '预览与本地接收器的消息不一致。');
    return result.text.trim();
}
