-- Seed the wiki's 대문 (front page) with a welcome and a syntax cheat sheet,
-- plus its first revision. Applied once by hand (data, not schema); kept here
-- so the starting content is on record. created_by/author_id are null, which
-- the UI shows as "팽클럽 위키". The 대문 can be edited but not deleted from
-- the UI.
with page as (
    insert into public.wiki_pages (title, content, created_by, updated_by)
    values ('대문', $wiki$'''팽클럽 위키'''에 오신 것을 환영합니다! 우리끼리 쓰는 나무위키~~의 하위호환~~입니다.[* 상위호환이라고 우기는 사람도 있다.]

== 이용 방법 ==
* 위 검색창에 문서 이름을 치면 바로 가고, 없는 문서면 새로 만들 수 있어요.
* 편집은 로그인한 사람만 할 수 있고, 누가 무엇을 고쳤는지 '''역사'''에 전부 남습니다. ~~그러니 뒷감당은 각자~~
* 망가져도 괜찮아요. 역사에서 언제든 예전 버전으로 되돌릴 수 있어요.

== 문법 ==
=== 글자 꾸미기 ===
* {{{'''굵게'''}}} → '''굵게'''
* {{{''기울임''}}} → ''기울임''
* {{{~~취소선~~}}} → ~~취소선~~
* {{{__밑줄__}}} → __밑줄__
* {{{{{{+2 크게}}}}}} → {{{+2 크게}}}, {{{{{{-1 작게}}}}}} → {{{-1 작게}}}
* {{{{{{#red 빨강}}}}}} → {{{#red 빨강}}}

=== 링크와 각주 ===
* {{{[[문서 이름]]}}} → [[대문]] (없는 문서는 [[아직 없는 문서|빨간색]]으로 보여요)
* {{{[[문서 이름|보이는 글자]]}}} → [[대문|여기]]
* {{{[* 각주 내용]}}} → 이런 식으로 달려요.[* 나무위키의 꽃. 진지한 문장 끝에 드립을 다는 용도로 쓴다.]

=== 문단 ===
* {{{== 제목 ==}}} 처럼 쓰면 문단 제목이 되고, 제목이 2개 넘으면 목차가 자동으로 생겨요.
* 줄 앞에 {{{* }}}를 붙이면 목록, {{{> }}}를 붙이면 인용이에요.
* {{{----}}} 는 가로줄이에요.

----
> 위키는 사실을 기록하는 곳이다. 여기는 아닐 수도 있다.$wiki$, null, null)
    returning id, title, content
)
insert into public.wiki_revisions (page_id, title, content, summary, action, author_id)
select id, title, content, '대문 만들기', 'create', null from page;
