// 업무일지 목록을 며칠씩 읽어 바로 내보낸다.
//
// 예전에는 모든 일지를 읽어 한 덩어리로 만든 뒤 보냈다. 서버 메모리는 128MB까지라
// 일지가 늘거나 여러 사람이 한꺼번에 열면 목록이 안 뜰 수 있었다.
// 받는 쪽이 보는 글자는 예전과 같다: {"ok":true,"logs":[…],"totalCount":n}

/* 하루에 많아야 14건(2근무 × 7보직)이라 5일이면 70건. 첨부파일을 80건씩 찾으므로 한 번에 끝난다. */
const DATES_PER_READ = 5;
const READS_AT_ONCE = 2;

/* dates는 최근 날짜부터. readLogs(from, to)는 그 사이 일지를 보낼 순서대로 돌려준다. */
async function* listText(dates, readLogs) {
  const reads = [];
  let index = 0;

  const readAhead = () => {
    while (index < dates.length && reads.length < READS_AT_ONCE) {
      const part = dates.slice(index, index + DATES_PER_READ);
      const logs = readLogs(part.at(-1), part[0]);
      logs.catch(() => {}); // 보내기를 그만둔 뒤의 실패는 알릴 곳이 없다
      reads.push(logs);
      index += DATES_PER_READ;
    }
  };

  let text = '{"ok":true,"logs":[';
  let count = 0;
  readAhead();

  while (reads.length) {
    const logs = await reads.shift();
    readAhead(); // 보내는 동안 다음 며칠을 미리 읽는다

    for (const log of logs) {
      text += (count ? ',' : '') + JSON.stringify(log);
      count += 1;
    }

    yield text;
    text = '';
  }

  yield `${text}],"totalCount":${count}}`;
}

/* 처음 며칠을 못 읽으면 예외가 나므로 부른 쪽이 오류로 답할 수 있다.
   보내는 중에 못 읽으면 글자가 중간에 끊긴다. 화면은 끊긴 목록을 쓰지 않고 가진 목록을 그대로 둔다. */
export async function streamShiftLogList(dates, readLogs) {
  const encoder = new TextEncoder();
  const texts = listText(dates, readLogs);
  const first = await texts.next();

  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(first.value));
    },

    async pull(controller) {
      try {
        const { value, done } = await texts.next();

        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (error) {
        console.error('업무일지 목록을 보내다가 멈췄습니다:', error);
        throw error;
      }
    },

    cancel() {
      return texts.return();
    }
  });
}
