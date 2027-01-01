// lib/version.js — the version of the site and what changed. The newest release
// comes first; add one with every push (see CLAUDE.md). Running copies fetch this
// file to find out that they are old (features/update.js), so keep the form
// version: "x.y.z".
//   1.7.x  the normal step, for fixes, tweaks and small additions alike
//   1.x.0  rare: a whole new part of the site. When unsure, take the small step.
export const RELEASES = [
    { version: "1.7.32", date: "2027-01-02", notes: [
        "일정을 추가하거나 고치거나 복사하면 기다리지 않고 바로 달력에 보여요",
        "저장하지 못한 일정은 다시 시도할 수 있어요"
    ] },
    { version: "1.7.31", date: "2027-01-02", notes: [
        "PC에서 오늘 날짜의 파란 원이 일정에 닿지 않아요"
    ] },
    { version: "1.7.30", date: "2027-01-02", notes: [
        "PC에서 달력 위쪽을 줄이고 일정 사이 간격을 넓혔어요"
    ] },
    { version: "1.7.29", date: "2027-01-02", notes: [
        "PC에서 달력의 일정 제목이 가운데로 오고 조금 커졌어요",
        "일정 높이가 어느 달에서나 같아요"
    ] },
    { version: "1.7.28", date: "2027-01-02", notes: [
        "PC에서 달력의 일정이 아주 조금 더 높아졌어요"
    ] },
    { version: "1.7.27", date: "2026-12-31", notes: [
        "아이패드를 세웠을 때 체중 카드의 숫자가 잘리던 것을 고쳤어요"
    ] },
    { version: "1.7.26", date: "2026-12-31", notes: [
        "디데이, 게임 티어, 랭크, 시간표, 프로필이 캘린더와 같은 디자인으로 바뀌었어요",
        "기록과 수정 화면이 아래에서 올라오는 창으로 열려요",
        "체중 탭은 기록하는 사람에게만 보여요"
    ] },
    { version: "1.7.25", date: "2026-12-31", notes: [
        "프로필 사진이 화면보다 유난히 밝게 보이던 것을 고쳤어요"
    ] },
    { version: "1.7.24", date: "2026-12-30", notes: [
        "할 일 알림을 시험하고 있어요"
    ] },
    { version: "1.7.23", date: "2026-12-30", notes: [
        "할 일 알림을 준비하고 있어요"
    ] },
    { version: "1.7.22", date: "2026-12-29", notes: [
        "날짜별 일정의 글씨가 조금 얇아졌어요",
        "아이패드 앱에서 화면 위쪽이 흐려지던 것을 고쳤어요"
    ] },
    { version: "1.7.21", date: "2026-12-29", notes: [
        "11인치 아이패드 가로 화면에서 달력의 일정이 조금 더 높아지고 글씨는 조금 얇아졌어요"
    ] },
    { version: "1.7.20", date: "2026-12-28", notes: [
        "11인치 아이패드를 가로로 두면 앱 화면이 나와요. 고른 날짜의 일정은 달력 오른쪽에 계속 보여요"
    ] },
    { version: "1.7.19", date: "2026-12-25", notes: [
        "든 일정이 손가락에 딱 붙어서 움직여요",
        "일정을 든 채 달을 넘길 때도 달력이 손가락을 따라 부드럽게 넘어가요"
    ] },
    { version: "1.7.18", date: "2026-12-25", notes: [
        "든 일정이 손가락을 그대로 따라오고, 위아래든 옆이든 목록을 조금만 벗어나면 달력으로 나와요"
    ] },
    { version: "1.7.17", date: "2026-12-25", notes: [
        "PC에서는 일정을 오른쪽으로 밀어서 삭제해요. 왼쪽으로 끌면 달력으로 가져가요",
        "아이폰에서 일정을 꾹 눌러 드는 동작을 고쳤어요"
    ] },
    { version: "1.7.16", date: "2026-12-25", notes: [
        "일정을 꾹 누르면 바로 들려요. 옆으로 조금만 끌면 달력 위로 가져갈 수 있어요"
    ] },
    { version: "1.7.15", date: "2026-12-25", notes: [
        "일정은 날짜 창이나 오른쪽 패널에서 끌어요. 끄는 동안 다른 손가락으로 달을 넘길 수 있어요",
        "휴대폰에서 고른 날짜를 다시 누르면 그날의 일정이 떠요"
    ] },
    { version: "1.7.14", date: "2026-12-25", notes: [
        "일정을 끌어 다른 날짜에 놓으면 그 옆에서 이동이나 복사를 고를 수 있어요. 휴대폰에서는 일정을 꾹 눌러서 끌어요"
    ] },
    { version: "1.7.13", date: "2026-12-25", notes: [
        "PC 왼쪽 메뉴에서 카테고리를 접을 수 있어요",
        "PC 달력의 일정 크기를 하루 5개가 보이는 만큼 키웠어요",
        "버전별 변경점을 다시 하나씩 보여줘요"
    ] },
    { version: "1.7.12", date: "2026-12-25", notes: ["다른 날짜를 누를 때 이전 날짜의 일정이 깜빡이지 않아요"] },
    { version: "1.7.11", date: "2026-12-25", notes: [
        "모아보기가 새로워졌어요. 태그와 카테고리마다 마지막이 언제였는지 바로 보여요",
        "친구의 모아보기도 볼 수 있고, 무엇을 보일지 고를 수 있어요"
    ] },
    { version: "1.7.10", date: "2026-12-24", notes: ["PC 달력에서 하루에 더 많은 일정이 보여요"] },
    { version: "1.7.9", date: "2026-12-24", notes: ["일정을 밀어서 삭제할 때 확인 창과 함께 자연스럽게 움직여요"] },
    { version: "1.7.8", date: "2026-12-24", notes: ["일정을 지우거나 창을 열 때 화면이 흔들리던 문제를 고쳤어요"] },
    { version: "1.7.7", date: "2026-12-24", notes: [
        "한 기기에서 바꾼 일정이 다른 기기에도 바로 나타나요",
        "PC에서 일정을 클릭하면 날짜를 볼지, 일정을 바로 열지 고를 수 있어요",
        "완료할 때와 일정을 불러올 때의 움직임이 자연스러워졌어요"
    ] },
    { version: "1.7.6", date: "2026-12-24", notes: [
        "앱을 켤 때 달력 높이가 잠깐 바뀌던 문제를 고쳤어요",
        "일정을 불러오는 동안 회색 막대가 달력 여기저기를 돌아다녀요",
        "PC에서 날짜에 마우스를 올리면 나오던 + 버튼을 없앴어요",
        "PC에서 일정을 추가할 때 입력창 테두리가 깜빡이지 않아요"
    ] },
    { version: "1.7.5", date: "2026-12-24", notes: [
        "일정을 왼쪽으로 밀면 나오는 삭제 버튼을 깔끔하게 다듬었어요. PC에서도 밀어서 삭제해요",
        "목록과 창의 줄 맞춤, 스크롤 가장자리, 기간 선택 표시를 다듬었어요"
    ] },
    { version: "1.7.4", date: "2026-12-24", notes: ["앱을 열면 지난번에 본 일정이 바로 보이고, 이어서 최신으로 바뀌어요"] },
    { version: "1.7.3", date: "2026-12-24", notes: ["앱이 더 빨리 열려요", "기다리는 동안 빈 달력을 먼저 보여줘요"] },
    { version: "1.7.2", date: "2026-12-24", notes: [
        "카테고리를 삭제해도 기존 일정은 그 카테고리의 이름과 색을 그대로 유지해요"
    ] },
    { version: "1.7.1", date: "2026-12-24", notes: [
        "휴대폰 달력에서 나란한 일정의 간격을 조금 넓혔어요",
        "로그인 안내를 화면 가운데로 옮겼어요"
    ] },
    { version: "1.7.0", date: "2026-12-24", notes: [
        "다크 모드가 생겼어요. 기기 설정을 따르고, 화면 모드에서 직접 고를 수도 있어요"
    ] },
    { version: "1.6.0", date: "2026-12-24", notes: [
        "태블릿을 세로로 들면 앱 화면, 가로로 들면 넓은 화면이 나와요",
        "태블릿에서도 앱 설치 안내를 볼 수 있어요",
        "휴대폰은 세로 화면으로만 써요"
    ] },
    { version: "1.5.0", date: "2026-12-24", notes: [
        "앱이 스스로 새 버전으로 업데이트되고, 여기서 버전을 확인할 수 있어요",
        "PC 오른쪽 아래에 할 일 추가 칸을 고정했어요",
        "앱 아이콘이 캘린더 모양으로 바뀌었어요"
    ] },
    { version: "1.4.0", date: "2026-12-24", notes: [
        "PC 캘린더가 넓은 3단 화면이 됐어요",
        "PC에서 일정을 끌어 다른 날로 옮길 수 있어요"
    ] },
    { version: "1.3.0", date: "2026-12-24", notes: [
        "인증된 사용자는 체중을 기록할 수 있어요",
        "친구 캘린더를 친구 탭 안에서 봐요",
        "날짜를 꾹 누르면 바로 새 일정을 적어요"
    ] },
    { version: "1.2.0", date: "2026-12-24", notes: ["휴대폰 하단 탭을 캘린더 중심으로 바꿨어요", "일정이 많아도 달력이 스크롤되지 않아요"] },
    { version: "1.1.0", date: "2026-12-24", notes: ["끌어서 기간 일정을 만들 수 있어요", "움직임과 눌림 반응을 다듬었어요"] },
    { version: "1.0.0", date: "2026-12-23", notes: ["캘린더가 생겼어요", "홈 화면에 앱으로 추가할 수 있어요"] }
];

export const VERSION = RELEASES[0].version;

// What an iPhone copies once, when the app is added to the home screen, and never
// updates: name, icon, start address. Raise the number here and in start_url
// (manifest.webmanifest) when one of them changes. required: true when the app
// can't do without it.
export const SHELL = { number: 2, required: false, reason: "앱 아이콘이 캘린더 모양으로 바뀌었어요." };

// is a newer than b?
export function newer(a, b) {
    const [x, y] = [a, b].map((version) => version.split(".").map(Number));
    const at = x.findIndex((part, index) => part !== y[index]);
    return at >= 0 && x[at] > y[at];
}
