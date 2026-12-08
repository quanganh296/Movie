import type { CharacterProfile, DialogueLine, SubtitleDisplayMode } from '../types';

export const CHARACTER_PALETTE = [
  '#f59e0b', // Amber Gold
  '#38bdf8', // Sky Cyan
  '#a78bfa', // Soft Violet
  '#34d399', // Emerald
  '#fb7185', // Rose
  '#f97316', // Orange
  '#2dd4bf', // Teal
  '#e879f9', // Fuchsia
  '#facc15', // Yellow
  '#60a5fa', // Blue
];

export function pickCharacterColor(index: number): string {
  return CHARACTER_PALETTE[index % CHARACTER_PALETTE.length];
}

function parseTimestamp(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':').map((p) => Number.parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return parts[0] || 0;
}

export function formatSrtTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function formatVttTime(seconds: number): string {
  return formatSrtTime(seconds).replace(',', '.');
}

function cleanHtmlTags(text: string): string {
  return text
    .replace(/<v\s+[^>]+>/gi, '')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .replace(/\{\\[^}]+\}/g, '')
    .replace(/\\N|\\n/g, '\n')
    .trim();
}

/**
 * Extract speaker/character name from common subtitle conventions:
 * - WebVTT: <v Character Name>Dialogue</v>
 * - Brackets: [Tony]: Hello  or  [Tony] Hello
 * - Parentheses: (Shaman) Come closer
 * - Colon screenplay: SINTEL: Wait!  or  Dr. Strange: Listen to me.
 */
export function extractSpeakerAndText(rawText: string, explicitSpeaker?: string): {
  speaker?: string;
  text: string;
} {
  let speaker = explicitSpeaker?.trim() || undefined;
  let working = rawText.trim();

  // Check WebVTT <v Name>
  if (!speaker) {
    const vttMatch = working.match(/^<v\s+([^>]+)>/i);
    if (vttMatch) {
      speaker = vttMatch[1].trim();
      working = working.replace(/^<v\s+[^>]+>/i, '').replace(/<\/v>/gi, '').trim();
    }
  }

  working = cleanHtmlTags(working);

  if (!speaker) {
    // Pattern 1: [Speaker]: Text or [Speaker] Text
    const bracketMatch = working.match(/^\[([^\]]{1,28})\]\s*:?\s+([\s\S]+)$/);
    if (bracketMatch && !/^\d+$/.test(bracketMatch[1])) {
      speaker = bracketMatch[1].trim();
      working = bracketMatch[2].trim();
    }
  }

  if (!speaker) {
    // Pattern 2: - Speaker: Text or Speaker: Text
    const colonMatch = working.match(/^(?:-\s*)?([A-Za-zÀ-ỹ0-9_.\s]{1,26}):\s+([\s\S]+)$/);
    if (
      colonMatch &&
      !/^https?$/i.test(colonMatch[1].trim()) &&
      !/^\d+$/.test(colonMatch[1].trim())
    ) {
      const candidate = colonMatch[1].trim();
      // Avoid splitting normal sentences like "Note: ..." or long clauses with >3 words
      if (candidate.split(/\s+/).length <= 3) {
        speaker = candidate;
        working = colonMatch[2].trim();
      }
    }
  }

  return { speaker, text: working };
}

function parseAssSubtitles(content: string): DialogueLine[] {
  const lines = content.split(/\r?\n/);
  let formatFields: string[] = [];
  const results: DialogueLine[] = [];
  let idx = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^Format:/i.test(line)) {
      formatFields = line
        .replace(/^Format:/i, '')
        .split(',')
        .map((f) => f.trim().toLowerCase());
      continue;
    }

    if (/^Dialogue:/i.test(line)) {
      const payload = line.replace(/^Dialogue:/i, '').trim();
      const fieldCount = formatFields.length || 10;
      const parts: string[] = [];
      let current = payload;

      for (let i = 0; i < fieldCount - 1; i++) {
        const commaIdx = current.indexOf(',');
        if (commaIdx === -1) break;
        parts.push(current.slice(0, commaIdx).trim());
        current = current.slice(commaIdx + 1);
      }
      parts.push(current.trim());

      const startIdx = formatFields.indexOf('start') !== -1 ? formatFields.indexOf('start') : 1;
      const endIdx = formatFields.indexOf('end') !== -1 ? formatFields.indexOf('end') : 2;
      const nameIdx = formatFields.indexOf('name') !== -1 ? formatFields.indexOf('name') : 4;
      const textIdx = formatFields.indexOf('text') !== -1 ? formatFields.indexOf('text') : parts.length - 1;

      const startTime = parseTimestamp(parts[startIdx] || '0');
      const endTime = parseTimestamp(parts[endIdx] || '0');
      const actorName = parts[nameIdx]?.trim();
      const rawText = parts[textIdx] || '';

      const { speaker, text } = extractSpeakerAndText(
        rawText,
        actorName && actorName.toLowerCase() !== 'default' ? actorName : undefined
      );

      if (text) {
        idx += 1;
        results.push({
          id: `sub-ass-${idx}-${Date.now()}`,
          startTime,
          endTime: endTime > startTime ? endTime : startTime + 2.5,
          speaker,
          originalText: text,
        });
      }
    }
  }

  return results.sort((a, b) => a.startTime - b.startTime);
}

function parseSrtOrVtt(content: string): DialogueLine[] {
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const blocks = normalized.split(/\n{2,}/);
  const results: DialogueLine[] = [];
  let idx = 0;

  for (const block of blocks) {
    const rawLines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (rawLines.length === 0) continue;
    if (/^WEBVTT/i.test(rawLines[0]) || /^NOTE/i.test(rawLines[0])) continue;

    const timeLineIndex = rawLines.findIndex((l) => l.includes('-->'));
    if (timeLineIndex === -1) continue;

    const timeLine = rawLines[timeLineIndex];
    const [startRaw, endRawWithSettings] = timeLine.split('-->');
    if (!startRaw || !endRawWithSettings) continue;

    const endRaw = endRawWithSettings.trim().split(/\s+/)[0];
    const startTime = parseTimestamp(startRaw);
    const endTime = parseTimestamp(endRaw);

    const textLines = rawLines.slice(timeLineIndex + 1);
    const rawText = textLines.join('\n').trim();
    if (!rawText) continue;

    const { speaker, text } = extractSpeakerAndText(rawText);
    if (!text) continue;

    idx += 1;
    results.push({
      id: `sub-${idx}-${Math.round(startTime * 100)}`,
      startTime,
      endTime: endTime > startTime ? endTime : startTime + 2.5,
      speaker,
      originalText: text,
    });
  }

  return results.sort((a, b) => a.startTime - b.startTime);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function parseYouTubeJson3(content: string): DialogueLine[] {
  try {
    const data = JSON.parse(content);
    const events = Array.isArray(data?.events) ? data.events : [];
    const results: DialogueLine[] = [];
    let idx = 0;

    for (const ev of events) {
      if (!Array.isArray(ev?.segs) || typeof ev?.tStartMs !== 'number') continue;
      const rawText = ev.segs
        .map((s: any) => (typeof s?.utf8 === 'string' ? s.utf8 : ''))
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      if (!rawText) continue;

      const startTime = ev.tStartMs / 1000;
      const durMs = typeof ev.dDurationMs === 'number' && ev.dDurationMs > 0 ? ev.dDurationMs : 2800;
      const endTime = startTime + durMs / 1000;
      const { speaker, text } = extractSpeakerAndText(decodeHtmlEntities(rawText));
      if (!text) continue;

      idx += 1;
      results.push({
        id: `sub-ytj-${idx}-${Math.round(startTime * 100)}`,
        startTime,
        endTime,
        speaker,
        originalText: text,
        source: 'web-track',
      });
    }
    return results.sort((a, b) => a.startTime - b.startTime);
  } catch {
    return [];
  }
}

function parseTimedTextXml(content: string): DialogueLine[] {
  const results: DialogueLine[] = [];
  let idx = 0;

  // Format A: YouTube XML <text start="1.23" dur="2.5">...</text>
  const textTagRegex = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let match: RegExpExecArray | null;
  while ((match = textTagRegex.exec(content)) !== null) {
    const attrs = match[1];
    const body = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (!body) continue;

    const startMatch = attrs.match(/\bstart="([^"]+)"/i);
    const durMatch = attrs.match(/\bdur="([^"]+)"/i);
    const startTime = Number.parseFloat(startMatch?.[1] || '0') || 0;
    const dur = Number.parseFloat(durMatch?.[1] || '2.8') || 2.8;
    const { speaker, text } = extractSpeakerAndText(body);
    if (!text) continue;

    idx += 1;
    results.push({
      id: `sub-xml-${idx}-${Math.round(startTime * 100)}`,
      startTime,
      endTime: startTime + Math.max(0.8, dur),
      speaker,
      originalText: text,
      source: 'web-track',
    });
  }

  if (results.length > 0) {
    return results.sort((a, b) => a.startTime - b.startTime);
  }

  // Format B: TTML / srv3 <p t="1230" d="2500"> or <p begin="00:00:01.2" end="00:00:04.0">
  const pTagRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  while ((match = pTagRegex.exec(content)) !== null) {
    const attrs = match[1];
    const body = decodeHtmlEntities(
      match[2]
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/[ \t]{2,}/g, ' ')
        .trim()
    );
    if (!body) continue;

    let startTime = 0;
    let endTime = 3;
    const tMs = attrs.match(/\bt="(\d+)"/i);
    const dMs = attrs.match(/\bd="(\d+)"/i);
    const beginAttr = attrs.match(/\bbegin="([^"]+)"/i);
    const endAttr = attrs.match(/\bend="([^"]+)"/i);

    if (tMs) {
      startTime = Number(tMs[1]) / 1000;
      endTime = startTime + (dMs ? Number(dMs[1]) / 1000 : 2.8);
    } else if (beginAttr) {
      startTime = parseTimestamp(beginAttr[1].replace(/s$/i, ''));
      endTime = endAttr ? parseTimestamp(endAttr[1].replace(/s$/i, '')) : startTime + 2.8;
    }

    const { speaker, text } = extractSpeakerAndText(body);
    if (!text) continue;

    idx += 1;
    results.push({
      id: `sub-ttml-${idx}-${Math.round(startTime * 100)}`,
      startTime,
      endTime: endTime > startTime ? endTime : startTime + 2.5,
      speaker,
      originalText: text,
      source: 'web-track',
    });
  }

  return results.sort((a, b) => a.startTime - b.startTime);
}

export function parseSubtitleFile(
  content: string,
  filename = ''
): { dialogues: DialogueLine[]; characters: CharacterProfile[] } {
  const trimmed = content.trim();
  const lower = filename.toLowerCase();

  let dialogues: DialogueLine[] = [];

  if (trimmed.startsWith('{') && /"events"\s*:/.test(trimmed)) {
    dialogues = parseYouTubeJson3(trimmed);
  } else if (
    lower.endsWith('.xml') ||
    lower.endsWith('.ttml') ||
    lower.endsWith('.dfxp') ||
    /^<\?xml|^<transcript|^<timedtext|^<tt\b/i.test(trimmed)
  ) {
    dialogues = parseTimedTextXml(trimmed);
  } else if (
    lower.endsWith('.ass') ||
    lower.endsWith('.ssa') ||
    /\[Script Info\]/i.test(trimmed) ||
    /^Dialogue:/m.test(trimmed)
  ) {
    dialogues = parseAssSubtitles(trimmed);
  } else {
    dialogues = parseSrtOrVtt(trimmed);
  }

  const characters = buildCharacterProfiles(dialogues);
  return { dialogues, characters };
}

export function buildCharacterProfiles(
  dialogues: DialogueLine[],
  existing: CharacterProfile[] = []
): CharacterProfile[] {
  const map = new Map<string, CharacterProfile>();
  existing.forEach((c) => map.set(c.name.toLowerCase(), c));

  let colorIndex = existing.length;
  for (const line of dialogues) {
    if (!line.speaker?.trim()) continue;
    const key = line.speaker.trim().toLowerCase();
    if (!map.has(key)) {
      map.set(key, {
        name: line.speaker.trim(),
        color: pickCharacterColor(colorIndex++),
      });
    }
  }

  return Array.from(map.values());
}

export function exportSubtitles(
  dialogues: DialogueLine[],
  format: 'srt' | 'vtt',
  mode: SubtitleDisplayMode = 'bilingual'
): string {
  const formatTime = format === 'vtt' ? formatVttTime : formatSrtTime;
  const header = format === 'vtt' ? 'WEBVTT\n\n' : '';

  const body = dialogues
    .map((line, i) => {
      const prefix = line.speaker ? `[${line.speaker}]: ` : '';
      let content = '';
      if (mode === 'translated') {
        content = `${prefix}${line.translatedText || line.originalText}`;
      } else if (mode === 'original') {
        content = `${prefix}${line.originalText}`;
      } else {
        content = line.translatedText
          ? `${prefix}${line.originalText}\n${line.translatedText}`
          : `${prefix}${line.originalText}`;
      }

      const indexLine = format === 'srt' ? `${i + 1}\n` : '';
      return `${indexLine}${formatTime(line.startTime)} --> ${formatTime(line.endTime)}\n${content}`;
    })
    .join('\n\n');

  return header + body + '\n';
}
