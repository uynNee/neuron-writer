import type { Locale } from '../i18n/messages';
import type { NoteFile } from '../types/vault';
import { createNoteObject } from '../core/vaultIndexer';

/**
 * The example set opened from Home ("Open example"): three short notes about one everyday
 * moment, linked to each other and editable. Each one shows a group of things to try on
 * the page itself (after novelWriter's sample project).
 *
 * - Draft: writing and formatting (headings, strikethrough, bold, italic, highlight,
 *   quote, checklist), the toolbar and moving it, "/" commands and undo.
 * - Earlier notes: the target of links, one of them to a heading, with another name and a
 *   picture to compare against; try opening side by side, finding it by its other name,
 *   removing a link, or adding a picture.
 * - Conversation: a short Dialogue note; try changing a speaker, adding a reply or a link.
 */

interface ExampleText {
  draft: string;
  earlier: string;
  talk: string;
  imageName: string;
  imageAlt: string;
  /** Another name for the "earlier" note, used by a link in the draft. */
  earlierAlias: string;
  speakers: [string, string];
  bodies: { draft: string; earlier: string; talk: string };
}

const VI: ExampleText = {
  draft: 'Bản nháp',
  earlier: 'Ghi chép cũ',
  talk: 'Trao đổi',
  imageName: 'vi-du-tam-bien-do.svg',
  imageAlt: 'Tấm biển đỏ ở cửa trước',
  earlierAlias: 'bản ghi đầu tiên',
  speakers: ['Hà', 'Minh'],
  bodies: {
    draft: `## Chuyện đã xảy ra

~~Không ai đến cả.~~ **Mình đã đứng chờ nhầm cửa.**

Mình chụp ảnh tấm biển đỏ lúc 6:13. Trên đường về mới đọc hết tin nhắn.

> Mình tới rồi. Ở cửa sau, cạnh tấm biển xanh.

Lúc đó mình chỉ đọc được *Mình tới rồi* và ==bỏ qua nửa sau==. Mình đã xem lại [[Ghi chép cũ|bản ghi đầu tiên]], nhất là phần [[Ghi chép cũ#Hai tấm biển|hai tấm biển]]. Tin nhắn qua lại ở [[Trao đổi]].

## Cần xem lại

- [x] Sửa câu mở đầu.
- [ ] Thêm giờ trong tin nhắn.

## Thử ngay trên trang này

- Bôi đen vài chữ rồi bấm một nút trên thanh công cụ. Ctrl+Z để hoàn tác.
- Nắm sáu chấm ở đầu thanh, kéo sang cạnh trái, phải, trên hoặc dưới.
- Bấm nút Aa để đổi phông, cỡ chữ và giãn dòng.
- Ẩn hoặc hiện thanh công cụ trong menu ⋯ ở góc trên ghi chú.
- Gõ / ở đầu một dòng trống để đổi kiểu dòng hoặc chèn ngày giờ.
- Bấm vào số chữ ở chân trang để xem thống kê.
`,
    earlier: `Ghi lúc 6:20, vừa về tới nhà.

![{alt}]({image})

Cửa trước có tấm biển đỏ và khóa từ bên trong. Mình đứng đó mười lăm phút rồi về.

## Hai tấm biển

Cần đối chiếu: biển **đỏ** ở cửa trước, biển **xanh** ở cửa sau.

## Thử ngay trên trang này

- Shift + bấm vào [[Bản nháp]] để mở song song và so hai bản.
- Chuột phải vào liên kết đó để bỏ liên kết hoặc trỏ tới một đề mục. Chữ trên trang giữ nguyên.
- Ghi chú này có tên gọi khác là “bản ghi đầu tiên”. Gõ tên đó vào ô tìm ghi chú để tìm ra nó.
- Mở ngăn liên kết (Ctrl+Shift+\\) để thêm tên gọi khác và xem ghi chú nào nhắc tới ghi chú này.
- Dán hoặc kéo một ảnh của bạn vào đây.
`,
    talk: `> Tối hôm đó, lúc đã về nhà.

**Hà:** Mình đợi ở cửa sau gần nửa tiếng đấy.

**Minh:** (ngượng) Mình đứng ở cửa trước, cạnh tấm biển đỏ.

**Hà:** Mình có nhắn mà. Cạnh tấm biển xanh.

**Minh:** Mình chỉ đọc được mấy chữ đầu. Lần sau mình đọc hết.

> Bấm vào tên người nói để đổi người, hoặc nhấn Enter ở cuối một lượt để viết lượt đáp.

> Gõ [[ trong một lượt để liên kết tới ghi chú khác.
`
  }
};

const EN: ExampleText = {
  draft: 'Draft',
  earlier: 'Earlier notes',
  talk: 'Conversation',
  imageName: 'example-red-sign.svg',
  imageAlt: 'The red sign by the front door',
  earlierAlias: 'first version',
  speakers: ['Sam', 'Alex'],
  bodies: {
    draft: `## What happened

~~Nobody showed up.~~ **I waited at the wrong door.**

I took a photo of the red sign at 6:13. I read the whole message on the way home.

> I’m here. Round the back, by the blue sign.

I’d only read *I’m here* and ==missed the second half==. I went back to the [[Earlier notes|first version]], mostly the part about [[Earlier notes#The two signs|the two signs]]. The messages are in [[Conversation]].

## To check

- [x] Fix the first line.
- [ ] Add the time from the message.

## Try it on this page

- Select a few words, then use a button on the toolbar. Ctrl+Z undoes.
- Hold the six dots at the start of the toolbar and drag it to the left, right, top or bottom.
- Use the Aa button to change the font, text size and line spacing.
- Hide or show the toolbar from the ⋯ menu at the top of the note.
- Type / at the start of an empty line to change the line type or insert the date.
- Select the word count at the bottom to see more counts.
`,
    earlier: `Written at 6:20, just after I got home.

![{alt}]({image})

The front door had a red sign and was locked from inside. I stood there for fifteen minutes, then left.

## The two signs

To compare: the **red** sign at the front, the **blue** sign at the back.

## Try it on this page

- Shift-click [[Draft]] to open it side by side and compare the two.
- Right-click that link to remove it or point it to a heading. The words on the page stay the same.
- This note has another name, “first version”. Type it in the note search to find this note.
- Open the links panel (Ctrl+Shift+\\) to add other names and see which notes mention this one.
- Paste or drag in a picture of your own.
`,
    talk: `> That evening, back home.

**Sam:** I waited round the back for nearly half an hour.

**Alex:** (embarrassed) I was at the front, by the red sign.

**Sam:** I did message you. By the blue sign.

**Alex:** I only read the first few words. Next time I’ll read it all.

> Select a speaker’s name to change who is talking, or press Enter at the end of a line to write a reply.

> Type [[ in a line to link to another note.
`
  }
};

const TEXTS: Record<Locale, ExampleText> = { vi: VI, en: EN };

/** A plain drawing of a door with a red sign, used as the example picture. */
export const EXAMPLE_IMAGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">
<rect width="480" height="300" fill="#f4ede6"/>
<rect x="0" y="250" width="480" height="50" fill="#d9cfc4"/>
<rect x="170" y="60" width="140" height="190" rx="4" fill="#8a6f5a"/>
<rect x="182" y="72" width="116" height="178" rx="2" fill="#a2846c"/>
<circle cx="282" cy="165" r="6" fill="#e8d9a8"/>
<rect x="196" y="22" width="88" height="30" rx="6" fill="#c8323c"/>
<rect x="206" y="33" width="68" height="8" rx="4" fill="#ffffff" opacity="0.85"/>
<rect x="40" y="110" width="90" height="70" rx="4" fill="#cfe0ea"/>
<rect x="350" y="110" width="90" height="70" rx="4" fill="#cfe0ea"/>
</svg>`;

/** Titles of the example notes in every language (to find a set made earlier). */
export const EXAMPLE_FIRST_TITLES = [VI.draft, EN.draft];

/** The example notes, with `imagePath` (where the picture was saved) filled in. */
export function exampleNotes(locale: Locale, imagePath: string | null): NoteFile[] {
  const x = TEXTS[locale];
  const earlierBody = imagePath
    ? x.bodies.earlier.replace('{alt}', x.imageAlt).replace('{image}', encodeURI(imagePath))
    : x.bodies.earlier.replace(/!\[\{alt\}\]\(\{image\}\)\n\n/, '');
  return [
    createNoteObject(x.draft, x.bodies.draft, { flow: 'context' }),
    createNoteObject(x.earlier, earlierBody, { flow: 'context', aliases: [{ name: x.earlierAlias, by: [] }] }),
    createNoteObject(x.talk, x.bodies.talk, { flow: 'dialogue', speakers: x.speakers })
  ];
}

/** File name for the example picture in this language. */
export function exampleImageName(locale: Locale): string {
  return TEXTS[locale].imageName;
}
