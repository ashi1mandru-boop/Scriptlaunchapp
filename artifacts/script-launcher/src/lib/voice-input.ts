type SpeechResult = { isFinal: boolean; 0: { transcript: string } };
export type SpeechEvent = { resultIndex: number; results: ArrayLike<SpeechResult> };

// Mobile browsers can resend final results. Commit each result index once.
export function readDictation(event: SpeechEvent, committed: Set<number>) {
  const final: string[] = [], interim: string[] = [];
  for (let index = event.resultIndex; index < event.results.length; index++) {
    const result = event.results[index];
    if (!result.isFinal) interim.push(result[0].transcript);
    else if (!committed.has(index)) {
      committed.add(index);
      final.push(result[0].transcript);
    }
  }
  return { final: final.join(' ').trim(), interim: interim.join(' ').trim() };
}

export function appendDictation(value: string, transcript: string, maxLength: number) {
  const next = value + (value && !/\s$/.test(value) ? ' ' : '') + transcript;
  return next.length <= maxLength ? next : null;
}
