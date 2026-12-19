/**
 * 로그인 후 비밀번호 변경 모달 (관리자·강사·수강생 공통)
 */
export function changePasswordModalHtml(): string {
  return `
<div id="changePasswordModal" class="fixed inset-0 z-[200] hidden items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm" onclick="if(event.target===this) closeChangePasswordModal()">
  <div class="bg-white w-full max-w-md rounded-2xl shadow-[0_8px_24px_rgba(0,0,0,0.08)] border border-slate-200 overflow-hidden">
    <div class="px-6 py-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/80">
      <h3 id="cpTitle" class="text-[15px] font-bold text-slate-900">비밀번호 변경</h3>
      <button type="button" id="cpCloseBtn" onclick="closeChangePasswordModal()" class="w-9 h-9 rounded-full hover:bg-white text-slate-400 hover:text-slate-700 transition flex items-center justify-center">
        <i class="fas fa-times"></i>
      </button>
    </div>
    <form id="changePasswordForm" class="p-6 space-y-4" onsubmit="submitChangePassword(event)">
      <div id="cpForcedBanner" class="hidden rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-3 text-xs text-amber-900 leading-relaxed flex items-start gap-2">
        <i class="fas fa-shield-halved text-amber-600 mt-0.5 shrink-0"></i>
        <span>임시 비밀번호로 로그인하셨습니다. 안전한 이용을 위해 지금 바로 <b>새 비밀번호(6자 이상)</b>로 재설정해 주세요.</span>
      </div>
      <p id="cpSubtitle" class="text-xs text-slate-500 font-medium leading-relaxed">현재 비밀번호 확인 후 새 비밀번호를 설정합니다. (6자 이상)</p>
      <div>
        <label id="cpCurrentLabel" class="block text-[13px] text-slate-600 mb-1.5">현재 비밀번호</label>
        <input type="password" id="cpCurrent" required autocomplete="current-password"
          class="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-300" />
      </div>
      <div>
        <label class="block text-[13px] text-slate-600 mb-1.5">새 비밀번호</label>
        <input type="password" id="cpNew" required minlength="6" autocomplete="new-password" placeholder="6자 이상 입력"
          class="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-300" />
      </div>
      <div>
        <label class="block text-[13px] text-slate-600 mb-1.5">새 비밀번호 확인</label>
        <input type="password" id="cpConfirm" required minlength="6" autocomplete="new-password" placeholder="새 비밀번호 다시 입력"
          class="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-300" />
      </div>
      <p id="cpError" class="hidden text-xs font-bold text-red-500"></p>
      <button type="submit" id="cpSubmitBtn"
        class="w-full py-3.5 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 transition-colors duration-150">
        변경하기
      </button>
    </form>
  </div>
</div>
<script>
(function() {
  if (window.__changePasswordModalBound) return;
  window.__changePasswordModalBound = true;
  var isForced = false;

  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && !isForced) {
      var m = document.getElementById('changePasswordModal');
      if (m && !m.classList.contains('hidden')) {
        window.closeChangePasswordModal();
      }
    }
  });

  window.openChangePasswordModal = function(opts) {
    var m = document.getElementById('changePasswordModal');
    if (!m) return;
    isForced = Boolean(opts && opts.forced);
    var err = document.getElementById('cpError');
    if (err) { err.classList.add('hidden'); err.textContent = ''; }
    var form = document.getElementById('changePasswordForm');
    if (form) form.reset();

    var title = document.getElementById('cpTitle');
    var closeBtn = document.getElementById('cpCloseBtn');
    var banner = document.getElementById('cpForcedBanner');
    var subtitle = document.getElementById('cpSubtitle');
    var currentLabel = document.getElementById('cpCurrentLabel');
    var submitBtn = document.getElementById('cpSubmitBtn');

    if (isForced) {
      if (title) title.textContent = '새 비밀번호 재설정 (필수)';
      if (closeBtn) closeBtn.classList.add('hidden');
      if (banner) banner.classList.remove('hidden');
      if (subtitle) subtitle.classList.add('hidden');
      if (currentLabel) currentLabel.textContent = '임시 비밀번호 (현재 비밀번호)';
      if (submitBtn) submitBtn.textContent = '새 비밀번호 설정 완료';
    } else {
      if (title) title.textContent = '비밀번호 변경';
      if (closeBtn) closeBtn.classList.remove('hidden');
      if (banner) banner.classList.add('hidden');
      if (subtitle) subtitle.classList.remove('hidden');
      if (currentLabel) currentLabel.textContent = '현재 비밀번호';
      if (submitBtn) submitBtn.textContent = '변경하기';
    }

    m.classList.remove('hidden');
    m.classList.add('flex');
  };
  window.closeChangePasswordModal = function(forceBypass) {
    if (isForced && !forceBypass) return;
    var m = document.getElementById('changePasswordModal');
    if (!m) return;
    m.classList.add('hidden');
    m.classList.remove('flex');
  };
  window.submitChangePassword = async function(e) {
    e.preventDefault();
    var err = document.getElementById('cpError');
    var btn = document.getElementById('cpSubmitBtn');
    var current = (document.getElementById('cpCurrent') || {}).value || '';
    var next = (document.getElementById('cpNew') || {}).value || '';
    var confirm = (document.getElementById('cpConfirm') || {}).value || '';
    function showErr(msg) {
      if (!err) { alert(msg); return; }
      err.textContent = msg;
      err.classList.remove('hidden');
    }
    if (next.length < 6) { showErr('새 비밀번호는 6자 이상이어야 합니다.'); return; }
    if (current && current === next) { showErr('새 비밀번호는 현재(임시) 비밀번호와 다르게 입력해 주세요.'); return; }
    if (next !== confirm) { showErr('새 비밀번호가 일치하지 않습니다.'); return; }
    var token = localStorage.getItem('token') || '';
    if (!token) { showErr('로그인이 필요합니다.'); return; }
    var original = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>처리 중...'; }
    try {
      var res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: JSON.stringify({ current_password: current, new_password: next })
      });
      var json = await res.json();
      if (json.success) {
        try {
          var uStr = localStorage.getItem('user');
          if (uStr) {
            var uObj = JSON.parse(uStr);
            uObj.is_initial_login = 0;
            localStorage.setItem('user', JSON.stringify(uObj));
          }
        } catch (ex) {}
        isForced = false;
        alert(json.message || '새 비밀번호가 설정되었습니다.');
        closeChangePasswordModal(true);
      } else {
        showErr(json.error || '변경에 실패했습니다.');
      }
    } catch (ex) {
      showErr('서버 연결에 실패했습니다.');
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = original; }
    }
  };
})();
</script>
`;
}
