(function () {
    var currentSessionId = null;
    var enrolledList = [];
    var droppedList = [];
    var candidateList = [];
    var coursesData = [];

    function token() {
        return localStorage.getItem('token') || '';
    }

    function headers() {
        var h = { 'Content-Type': 'application/json' };
        if (token()) h['Authorization'] = 'Bearer ' + token();
        return h;
    }

    function sendPinEmail(userIds) {
        if (!currentSessionId) {
            alert('회차를 먼저 선택하세요.');
            return;
        }
        var body = {};
        if (userIds && userIds.length) body.user_ids = userIds;
        fetch('/api/course-sessions/' + currentSessionId + '/enrollments/send-pin', {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify(body)
        }).then(function (r) { return r.json(); }).then(function (res) {
            if (res.success) alert((res.sent || 0) + '명에게 안내 메일을 보냈습니다.' + (res.failed ? (' (실패 ' + res.failed + '건)') : ''));
            else alert(res.error || '발송에 실패했습니다.');
        }).catch(function () { alert('발송 중 오류가 발생했습니다.'); });
    }

    function loadSessions() {
        var select = document.getElementById('enrollSessionSelect');
        if (!select) return Promise.resolve();
        return fetch('/api/course-sessions?limit=500', { headers: headers() })
            .then(function (r) { return r.json(); })
            .then(function (json) {
                if (!json.success || !json.data) return;
                var list = json.data;
                coursesData = list;
                select.innerHTML = '<option value="">회차를 선택하세요</option>' + list.map(function (s) {
                    var label = (s.course_name || s.course_title || '과정') + ' - ' + (s.session_number || '') + '차';
                    if (s.session_name) label += ' ' + s.session_name;
                    return '<option value="' + s.id + '">' + (label || s.id).replace(/</g, '&lt;') + '</option>';
                }).join('');
            })
            .catch(function (e) { console.error(e); });
    }

    function loadEnrolled() {
        if (!currentSessionId) return;
        fetch('/api/course-sessions/' + currentSessionId + '/enrollments', { headers: headers() })
            .then(function (r) { return r.json(); })
            .then(function (json) {
                if (!json.success) return;
                enrolledList = json.data || [];
                droppedList = json.dropped || [];
                renderDropped(droppedList, json.drop_reasons || {});
                var tbody = document.getElementById('enrolledListBody');
                var countEl = document.getElementById('enrolledCount');
                if (countEl) countEl.textContent = enrolledList.length + '명';
                if (!tbody) return;
                if (enrolledList.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="3" class="p-4 text-center text-slate-400 text-xs">등록된 수강생이 없습니다.</td></tr>';
                    loadCandidates();
                    return;
                }
                tbody.innerHTML = enrolledList.map(function (e) {
                    var name = (e.name || '').replace(/</g, '&lt;');
                    var phone = (e.phone || '').replace(/</g, '&lt;');
                    var attCount = Number(e.attendance_count || 0);
                    return '<tr class="hover:bg-slate-50 group">' +
                        '<td class="p-2 text-slate-700 font-medium cursor-pointer hover:text-blue-600 transition" onclick="window.location.href=\'/admin/students/' + e.user_id + '/journey\'" title="여정 관리로 이동">' +
                        name + ' <i class="fas fa-external-link-alt text-[10px] ml-1 opacity-0 group-hover:opacity-100 transition"></i></td>' +
                        '<td class="p-2 text-slate-600">' + phone + '</td>' +
                        '<td class="p-2 text-center whitespace-nowrap">' +
                        '<button type="button" class="text-sky-600 hover:text-sky-800 text-xs font-bold enroll-send-pin mr-2" data-user-id="' + e.user_id + '">메일</button>' +
                        '<button type="button" class="text-amber-600 hover:text-amber-800 text-xs font-bold enroll-reset-pwd mr-2" data-user-id="' + e.user_id + '" data-name="' + name.replace(/"/g, '&quot;') + '" data-email="' + esc(e.email || '') + '" title="임시 비밀번호 발급 — 다음 로그인 시 새 비밀번호 재설정 필수">임시비번 발급</button>' +
                        '<button type="button" class="text-rose-600 hover:text-rose-800 text-xs font-bold enroll-dropout mr-2" data-user-id="' + e.user_id + '" data-name="' + name.replace(/"/g, '&quot;') + '" data-attendance-count="' + attCount + '" title="수강 중 포기 — 기록 보존 및 출석부 (중도탈락) 표기">중도포기</button>' +
                        '<button type="button" class="text-slate-500 hover:text-red-700 text-xs font-bold enroll-remove" data-user-id="' + e.user_id + '" data-name="' + name.replace(/"/g, '&quot;') + '" data-attendance-count="' + attCount + '" title="완전 삭제 — 출석부 등 모든 자료 미잔존">등록 취소</button>' +
                        '</td></tr>';
                }).join('');
                tbody.querySelectorAll('.enroll-reset-pwd').forEach(function (btn) {
                    btn.addEventListener('click', function () {
                        openEnrollResetPwdModal(
                            btn.getAttribute('data-user-id'),
                            btn.getAttribute('data-name'),
                            btn.getAttribute('data-email')
                        );
                    });
                });
                tbody.querySelectorAll('.enroll-dropout').forEach(function (btn) {
                    btn.addEventListener('click', function () {
                        openLeaveModal(
                            btn.getAttribute('data-user-id'),
                            btn.getAttribute('data-name'),
                            'dropout',
                            parseInt(btn.getAttribute('data-attendance-count') || '0', 10) || 0,
                            false
                        );
                    });
                });
                tbody.querySelectorAll('.enroll-remove').forEach(function (btn) {
                    btn.addEventListener('click', function () {
                        openLeaveModal(
                            btn.getAttribute('data-user-id'),
                            btn.getAttribute('data-name'),
                            'cancel',
                            parseInt(btn.getAttribute('data-attendance-count') || '0', 10) || 0,
                            false
                        );
                    });
                });
                tbody.querySelectorAll('.enroll-send-pin').forEach(function (btn) {
                    btn.addEventListener('click', function () {
                        var uid = btn.getAttribute('data-user-id');
                        if (!uid || !confirm('이 수강생에게 인증 코드 안내 메일을 보낼까요?')) return;
                        sendPinEmail([parseInt(uid, 10)]);
                    });
                });
                loadCandidates();
            })
            .catch(function (e) { console.error(e); });
    }

    function esc(v) {
        return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function renderDropped(list, reasons) {
        var tbody = document.getElementById('droppedListBody');
        var countEl = document.getElementById('droppedCount');
        if (countEl) countEl.textContent = list.length + '명';
        if (!tbody) return;
        if (list.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="p-4 text-center text-slate-400 text-xs">중도포기(중도탈락)한 훈련생이 없습니다.</td></tr>';
            return;
        }
        tbody.innerHTML = list.map(function (d) {
            var attCount = Number(d.attendance_count || 0);
            return '<tr class="hover:bg-rose-50/40">' +
                '<td class="p-2 text-slate-700 font-medium cursor-pointer hover:text-blue-600" onclick="window.location.href=\'/admin/students/' + d.user_id + '/journey\'">' + esc(d.name) + '</td>' +
                '<td class="p-2 text-slate-600 whitespace-nowrap">' + esc(d.dropped_at || '-') + '</td>' +
                '<td class="p-2"><span class="px-2 py-0.5 rounded-lg bg-rose-50 text-rose-600 text-xs font-bold">' + esc(reasons[d.drop_reason] || d.drop_reason || '-') + '</span></td>' +
                '<td class="p-2 text-slate-500 text-xs">' + esc(d.drop_memo || '') + '</td>' +
                '<td class="p-2 text-center whitespace-nowrap">' +
                '<button type="button" class="text-emerald-600 hover:text-emerald-800 text-xs font-bold enroll-restore mr-2" data-user-id="' + d.user_id + '">수강 복귀</button>' +
                '<button type="button" class="text-red-600 hover:text-red-800 text-xs font-bold enroll-dropped-cancel" data-user-id="' + d.user_id + '" data-name="' + esc(d.name || '') + '" data-attendance-count="' + attCount + '" title="완전 삭제 — 출석부 등 모든 자료에서 제거">등록 취소</button>' +
                '</td></tr>';
        }).join('');
        tbody.querySelectorAll('.enroll-restore').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var uid = btn.getAttribute('data-user-id');
                if (!uid || !confirm('중도포기(중도탈락)를 취소하고 다시 수강 중으로 되돌릴까요?')) return;
                fetch('/api/course-sessions/' + currentSessionId + '/enrollments/' + uid + '/restore', {
                    method: 'POST',
                    headers: headers()
                }).then(function (r) { return r.json(); }).then(function (res) {
                    if (res.success) loadEnrolled();
                    else alert(res.error || '복귀 처리 실패');
                }).catch(function () { alert('오류가 발생했습니다.'); });
            });
        });
        tbody.querySelectorAll('.enroll-dropped-cancel').forEach(function (btn) {
            btn.addEventListener('click', function () {
                openLeaveModal(
                    btn.getAttribute('data-user-id'),
                    btn.getAttribute('data-name'),
                    'cancel',
                    parseInt(btn.getAttribute('data-attendance-count') || '0', 10) || 0,
                    true
                );
            });
        });
    }

    var resetPwdUserId = null;

    function openEnrollResetPwdModal(uid, name, email) {
        var modal = document.getElementById('enrollResetPwdModal');
        if (!modal || !uid) return;
        resetPwdUserId = uid;
        var label = (name || '수강생') + (email ? ' (' + email + ')' : '');
        var t1 = document.getElementById('enrollResetPwdTarget');
        var t2 = document.getElementById('enrollResetPwdDoneTarget');
        var err = document.getElementById('enrollResetPwdErr');
        var chk = document.getElementById('enrollResetPwdSendEmail');
        var emailStatus = document.getElementById('enrollResetPwdEmailStatus');
        var btn = document.getElementById('enrollResetPwdConfirm');
        var s1 = document.getElementById('enrollResetPwdStep1');
        var s2 = document.getElementById('enrollResetPwdStep2');
        if (t1) t1.textContent = label;
        if (t2) t2.textContent = label;
        if (err) { err.classList.add('hidden'); err.textContent = ''; }
        if (chk) chk.checked = Boolean(email && email.indexOf('@') > 0);
        if (emailStatus) { emailStatus.className = 'hidden'; emailStatus.textContent = ''; }
        if (btn) { btn.disabled = false; btn.textContent = '임시 비밀번호 발급'; }
        if (s1) s1.classList.remove('hidden');
        if (s2) s2.classList.add('hidden');
        modal.classList.remove('hidden');
    }

    function closeEnrollResetPwdModal() {
        var modal = document.getElementById('enrollResetPwdModal');
        if (modal) modal.classList.add('hidden');
        resetPwdUserId = null;
    }

    function executeEnrollResetPwd() {
        if (!resetPwdUserId) return;
        var btn = document.getElementById('enrollResetPwdConfirm');
        var err = document.getElementById('enrollResetPwdErr');
        var chk = document.getElementById('enrollResetPwdSendEmail');
        var sendEmail = Boolean(chk && chk.checked);
        if (err) err.classList.add('hidden');
        if (btn) { btn.disabled = true; btn.textContent = '발급 중...'; }
        fetch('/api/users/' + encodeURIComponent(resetPwdUserId) + '/reset-password', {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ send_email: sendEmail })
        }).then(function (r) { return r.json(); }).then(function (res) {
            if (res && res.success) {
                var pwdEl = document.getElementById('enrollIssuedTempPwd');
                var emailStatus = document.getElementById('enrollResetPwdEmailStatus');
                if (pwdEl) pwdEl.textContent = res.temp_password || '';
                if (emailStatus) {
                    if (sendEmail && res.email_sent) {
                        emailStatus.textContent = '✓ 등록된 이메일로 임시 비밀번호 안내 메일을 발송했습니다.';
                        emailStatus.className = 'rounded-xl px-3.5 py-2.5 text-xs font-bold bg-emerald-50 border border-emerald-200 text-emerald-700';
                    } else if (sendEmail && res.email_error) {
                        emailStatus.textContent = '메일 발송 실패: ' + res.email_error;
                        emailStatus.className = 'rounded-xl px-3.5 py-2.5 text-xs font-bold bg-amber-50 border border-amber-200 text-amber-800';
                    } else {
                        emailStatus.className = 'hidden';
                    }
                }
                var s1 = document.getElementById('enrollResetPwdStep1');
                var s2 = document.getElementById('enrollResetPwdStep2');
                if (s1) s1.classList.add('hidden');
                if (s2) s2.classList.remove('hidden');
            } else {
                if (err) {
                    err.textContent = (res && res.error) || '임시 비밀번호 발급 실패';
                    err.classList.remove('hidden');
                }
                if (btn) { btn.disabled = false; btn.textContent = '임시 비밀번호 발급'; }
            }
        }).catch(function () {
            if (err) {
                err.textContent = '서버 연결 오류가 발생했습니다.';
                err.classList.remove('hidden');
            }
            if (btn) { btn.disabled = false; btn.textContent = '임시 비밀번호 발급'; }
        });
    }

    var dropoutUserId = null;
    var leaveModalTargetName = '';
    var leaveModalAttendanceCount = 0;
    var leaveModalAlreadyDropped = false;

    function kstToday() {
        return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
    }

    function getSelectedLeaveMode() {
        var cancelRadio = document.getElementById('leaveActionCancel');
        if (cancelRadio && cancelRadio.checked) return 'cancel';
        return 'dropout';
    }

    function syncLeaveModalUi() {
        var mode = getSelectedLeaveMode();
        var dropoutRadio = document.getElementById('leaveActionDropout');
        var cancelRadio = document.getElementById('leaveActionCancel');
        var dropoutCard = document.getElementById('leaveActionDropoutCard');
        var cancelCard = document.getElementById('leaveActionCancelCard');
        var fieldsBox = document.getElementById('dropoutFieldsBox');
        var warningBox = document.getElementById('cancelWarningBox');
        var warningDetail = document.getElementById('cancelWarningDetail');
        var submitBtn = document.getElementById('dropoutSubmit');
        var targetEl = document.getElementById('dropoutTarget');

        if (dropoutRadio) {
            dropoutRadio.disabled = leaveModalAlreadyDropped;
        }
        if (dropoutCard) {
            if (leaveModalAlreadyDropped) {
                dropoutCard.className = 'relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-slate-100 bg-slate-50 opacity-50 cursor-not-allowed transition';
            } else if (mode === 'dropout') {
                dropoutCard.className = 'relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-rose-500 bg-rose-50/50 cursor-pointer transition';
            } else {
                dropoutCard.className = 'relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-slate-200 bg-white hover:border-rose-300 cursor-pointer transition';
            }
        }
        if (cancelCard) {
            if (mode === 'cancel') {
                cancelCard.className = 'relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-red-600 bg-red-50/60 cursor-pointer transition';
            } else {
                cancelCard.className = 'relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-slate-200 bg-white hover:border-red-300 cursor-pointer transition';
            }
        }
        if (cancelRadio && mode === 'cancel') cancelRadio.checked = true;
        if (dropoutRadio && mode === 'dropout') dropoutRadio.checked = true;

        if (fieldsBox) fieldsBox.classList.toggle('hidden', mode !== 'dropout');
        if (warningBox) warningBox.classList.toggle('hidden', mode !== 'cancel');

        if (targetEl) {
            var who = leaveModalTargetName ? (leaveModalTargetName + ' 훈련생') : '이 훈련생';
            targetEl.textContent = mode === 'cancel'
                ? (who + '의 수강 등록을 완전히 취소합니다. (자료 미잔존)')
                : (who + '을 이 회차에서 중도포기(중도탈락) 처리합니다.');
        }

        if (warningDetail) {
            var attText = leaveModalAttendanceCount > 0
                ? ('현재 기록된 출결 ' + leaveModalAttendanceCount + '건을 포함하여 ')
                : '';
            warningDetail.textContent = attText + '해당 회차의 수강 배정·출결·평가·설문 응답 기록이 모두 영구 삭제되며, 출석부 등 어떤 자료에도 남지 않습니다.';
        }

        if (submitBtn) {
            if (mode === 'cancel') {
                submitBtn.textContent = '등록 취소 (자료 삭제)';
                submitBtn.className = 'px-4 py-2 rounded-xl text-sm font-bold bg-red-700 text-white hover:bg-red-800 transition';
            } else {
                submitBtn.textContent = '중도포기 처리';
                submitBtn.className = 'px-4 py-2 rounded-xl text-sm font-bold bg-rose-600 text-white hover:bg-rose-700 transition';
            }
        }
    }

    function openLeaveModal(uid, name, defaultMode, attendanceCount, alreadyDropped) {
        var modal = document.getElementById('dropoutModal');
        if (!modal || !uid) return;
        dropoutUserId = uid;
        leaveModalTargetName = name || '';
        leaveModalAttendanceCount = Number(attendanceCount || 0);
        leaveModalAlreadyDropped = !!alreadyDropped;

        var mode = alreadyDropped ? 'cancel' : (defaultMode === 'cancel' ? 'cancel' : 'dropout');
        var dropoutRadio = document.getElementById('leaveActionDropout');
        var cancelRadio = document.getElementById('leaveActionCancel');
        if (dropoutRadio) dropoutRadio.checked = (mode === 'dropout');
        if (cancelRadio) cancelRadio.checked = (mode === 'cancel');

        document.getElementById('dropoutDate').value = kstToday();
        document.getElementById('dropoutReason').value = '';
        document.getElementById('dropoutMemo').value = '';
        syncLeaveModalUi();
        modal.classList.remove('hidden');
    }

    function openDropoutModal(uid, name) {
        openLeaveModal(uid, name, 'dropout', 0, false);
    }

    function closeDropoutModal() {
        var modal = document.getElementById('dropoutModal');
        if (modal) modal.classList.add('hidden');
        dropoutUserId = null;
        leaveModalTargetName = '';
        leaveModalAttendanceCount = 0;
        leaveModalAlreadyDropped = false;
    }

    function submitDropout() {
        if (!dropoutUserId || !currentSessionId) return;
        var mode = getSelectedLeaveMode();
        var btn = document.getElementById('dropoutSubmit');

        if (mode === 'cancel') {
            var confirmMsg = leaveModalAttendanceCount > 0
                ? ('정말로 [' + (leaveModalTargetName || '수강생') + ']의 등록을 취소하시겠습니까?\n\n출결 기록 ' + leaveModalAttendanceCount + '건을 포함해 이 회차의 모든 수강 자료가 영구 삭제되며 복구할 수 없습니다.')
                : ('정말로 [' + (leaveModalTargetName || '수강생') + ']의 등록을 취소하시겠습니까?\n\n해당 회차의 모든 수강 자료가 삭제되어 출석부 등에 남지 않습니다.');
            if (!confirm(confirmMsg)) return;
            if (btn) btn.disabled = true;
            fetch('/api/course-sessions/' + currentSessionId + '/enrollments/' + dropoutUserId + '?force=1', {
                method: 'DELETE',
                headers: headers(),
                body: JSON.stringify({ force: true })
            }).then(function (r) { return r.json(); }).then(function (res) {
                if (btn) btn.disabled = false;
                if (res.success) {
                    closeDropoutModal();
                    loadEnrolled();
                } else {
                    alert(res.error || '등록 취소 실패');
                }
            }).catch(function () {
                if (btn) btn.disabled = false;
                alert('오류가 발생했습니다.');
            });
            return;
        }

        var reason = document.getElementById('dropoutReason').value;
        if (!reason) {
            alert('중도포기 사유를 선택하세요.');
            return;
        }
        if (btn) btn.disabled = true;
        fetch('/api/course-sessions/' + currentSessionId + '/enrollments/' + dropoutUserId + '/dropout', {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({
                dropped_at: document.getElementById('dropoutDate').value,
                reason: reason,
                memo: document.getElementById('dropoutMemo').value
            })
        }).then(function (r) { return r.json(); }).then(function (res) {
            if (btn) btn.disabled = false;
            if (res.success) {
                closeDropoutModal();
                loadEnrolled();
            } else {
                alert(res.error || '중도포기 처리 실패');
            }
        }).catch(function () {
            if (btn) btn.disabled = false;
            alert('오류가 발생했습니다.');
        });
    }

    // 이 회차 수강 중·중도탈락자를 뺀 전체 수강생 회원 (중도탈락자는 [수강 복귀]로 되돌림)
    function loadCandidates() {
        if (!currentSessionId) return;
        fetch('/api/course-sessions/' + currentSessionId + '/enrollment-candidates', { headers: headers() })
            .then(function (r) { return r.json(); })
            .then(function (json) {
                candidateList = (json && json.success && json.data) ? json.data : [];
                renderCandidates();
            })
            .catch(function (e) { console.error(e); candidateList = []; renderCandidates(); });
    }

    var JOURNEY_LABELS = {
        consulting: ['상담', 'bg-slate-100 text-slate-500'],
        registered: ['등록·발급', 'bg-sky-50 text-sky-600'],
        learning: ['집중 훈련', 'bg-emerald-50 text-emerald-600'],
        completed: ['수료', 'bg-indigo-50 text-indigo-600'],
        employed: ['취업', 'bg-amber-50 text-amber-600'],
        dropout: ['중도탈락', 'bg-rose-50 text-rose-600']
    };

    function candidateStatusHtml(s) {
        var parts = [];
        var j = JOURNEY_LABELS[s.journey_status];
        if (j) parts.push('<span class="px-1.5 py-0.5 rounded-md text-[11px] font-bold ' + j[1] + '">' + j[0] + '</span>');
        if (s.account_status === 'pending') parts.push('<span class="px-1.5 py-0.5 rounded-md text-[11px] font-bold bg-orange-50 text-orange-600">승인 대기</span>');
        if (s.current_course) parts.push('<span class="text-[11px] text-slate-400" title="현재 수강 중인 회차">' + esc(s.current_course) + '</span>');
        return parts.join(' ') || '<span class="text-[11px] text-slate-300">-</span>';
    }

    function renderCandidates() {
        var tbody = document.getElementById('candidateListBody');
        var search = (document.getElementById('enrollStudentSearch') && document.getElementById('enrollStudentSearch').value) || '';
        search = search.trim().toLowerCase();
        var filtered = candidateList;
        if (search) {
            var digits = search.replace(/\D/g, '');
            filtered = candidateList.filter(function (s) {
                return (s.name && s.name.toLowerCase().indexOf(search) >= 0) ||
                    (s.email && s.email.toLowerCase().indexOf(search) >= 0) ||
                    (digits && s.phone && s.phone.replace(/\D/g, '').indexOf(digits) >= 0);
            });
        }
        var countEl = document.getElementById('candidateCount');
        if (countEl) countEl.textContent = search ? (filtered.length + ' / ' + candidateList.length + '명') : ('전체 ' + candidateList.length + '명');
        var selectAll = document.getElementById('enrollSelectAll');
        if (selectAll) selectAll.checked = false;
        if (!tbody) return;
        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" class="p-4 text-center text-slate-400 text-xs">' +
                (candidateList.length === 0 ? '등록할 수 있는 수강생 회원이 없습니다.' : '검색 결과가 없습니다.') + '</td></tr>';
            return;
        }
        tbody.innerHTML = filtered.map(function (s) {
            return '<tr class="hover:bg-slate-50 cursor-pointer" onclick="if(event.target.type!==\'checkbox\'){var cb=this.querySelector(\'.enroll-cb\');cb.checked=!cb.checked;}">' +
                '<td class="p-2 text-center"><input type="checkbox" class="enroll-cb" value="' + s.id + '"></td>' +
                '<td class="p-2 text-slate-700 font-medium">' + esc(s.name) +
                (s.email ? '<div class="text-[11px] text-slate-400 font-normal">' + esc(s.email) + '</div>' : '') + '</td>' +
                '<td class="p-2 text-slate-600 whitespace-nowrap">' + esc(s.phone || '-') + '</td>' +
                '<td class="p-2">' + candidateStatusHtml(s) + '</td></tr>';
        }).join('');
    }

    function applySession() {
        var select = document.getElementById('enrollSessionSelect');
        if (!select || !select.value) {
            document.getElementById('enrollContent').classList.add('hidden');
            document.getElementById('enrollEmptyState').classList.remove('hidden');
            var info = document.getElementById('enrollSessionInfo');
            if (info) info.classList.add('hidden');
            return;
        }
        currentSessionId = parseInt(select.value, 10);
        document.getElementById('enrollEmptyState').classList.add('hidden');
        document.getElementById('enrollContent').classList.remove('hidden');

        var summary = document.getElementById('enrollSessionSummary');
        if (summary) summary.classList.add('hidden'); // Hide simple summary since we use detailed info

        var info = document.getElementById('enrollSessionInfo');
        if (info) {
            var session = coursesData.find(function (s) { return s.id === currentSessionId; });
            if (session) {
                info.classList.remove('hidden');

                var cName = (session.course_name || session.course_title || '과정명 없음');
                var cNameEl = document.getElementById('enrollCourseName');
                if (cNameEl) cNameEl.textContent = cName;

                var detailEl = document.getElementById('enrollSessionDetail');
                if (detailEl) {
                    var parts = [];
                    if (session.session_number != null) parts.push('<span class="font-bold">' + session.session_number + '차</span>');
                    if (session.session_name) parts.push('<span>' + (session.session_name).replace(/</g, '&lt;') + '</span>');

                    var start = (session.training_start_date || '').substring(0, 10);
                    var end = (session.training_end_date || '').substring(0, 10);
                    if (start && end) {
                        parts.push('<span class="text-emerald-600"><i class="far fa-calendar-alt mr-1"></i>' + start + ' ~ ' + end + '</span>');
                    }
                    if (session.instructor_names) {
                        parts.push('<span class="text-slate-500"><i class="fas fa-chalkboard-teacher mr-1"></i>' + (session.instructor_names).replace(/</g, '&lt;') + '</span>');
                    }

                    detailEl.innerHTML = parts.join('<span class="text-emerald-300 mx-2">|</span>');
                }
            } else {
                info.classList.add('hidden');
            }
        }

        loadEnrolled();
    }

    function getSessionIdFromUrl() {
        if (typeof window.ENROLL_SESSION_ID !== 'undefined' && window.ENROLL_SESSION_ID !== null) {
            return parseInt(window.ENROLL_SESSION_ID, 10);
        }
        var m = /[?&]sessionId=(\d+)/.exec(window.location.search || '');
        return m ? parseInt(m[1], 10) : null;
    }

    document.addEventListener('DOMContentLoaded', function () {
        var presetSessionId = getSessionIdFromUrl();

        loadSessions().then(function () {
            if (presetSessionId) {
                var select = document.getElementById('enrollSessionSelect');
                if (select && presetSessionId) {
                    select.value = String(presetSessionId);
                    applySession();
                }
            }
        });

        var loadBtn = document.getElementById('enrollLoadSession');
        if (loadBtn) loadBtn.addEventListener('click', applySession);

        var select = document.getElementById('enrollSessionSelect');
        if (select) select.addEventListener('change', function () {
            if (select.value) applySession();
            else {
                document.getElementById('enrollContent').classList.add('hidden');
                document.getElementById('enrollEmptyState').classList.remove('hidden');
            }
        });

        var selectAll = document.getElementById('enrollSelectAll');
        if (selectAll) {
            selectAll.addEventListener('change', function () {
                document.querySelectorAll('#candidateListBody .enroll-cb').forEach(function (cb) {
                    cb.checked = selectAll.checked;
                });
            });
        }

        var addBtn = document.getElementById('enrollAddSelected');
        if (addBtn) {
            addBtn.addEventListener('click', function () {
                if (!currentSessionId) {
                    alert('회차를 먼저 선택하세요.');
                    return;
                }
                var checked = [];
                document.querySelectorAll('#candidateListBody .enroll-cb:checked').forEach(function (cb) {
                    checked.push(parseInt(cb.value, 10));
                });
                if (checked.length === 0) {
                    alert('등록할 훈련생을 선택하세요.');
                    return;
                }
                addBtn.disabled = true;
                fetch('/api/course-sessions/' + currentSessionId + '/enrollments', {
                    method: 'POST',
                    headers: headers(),
                    body: JSON.stringify({ user_ids: checked })
                }).then(function (r) { return r.json(); }).then(function (res) {
                    addBtn.disabled = false;
                    if (res.success) {
                        loadEnrolled();
                        loadCandidates();
                        if (res.added !== undefined) alert(res.added + '명 등록되었습니다.');
                    } else {
                        alert(res.error || '등록 실패');
                    }
                }).catch(function () {
                    addBtn.disabled = false;
                    alert('오류가 발생했습니다.');
                });
            });
        }

        var sendAll = document.getElementById('enrollSendPin');
        if (sendAll) {
            sendAll.addEventListener('click', function () {
                if (!currentSessionId) {
                    alert('회차를 먼저 선택하세요.');
                    return;
                }
                if (!enrolledList.length) {
                    alert('등록된 수강생이 없습니다.');
                    return;
                }
                if (!confirm('등록된 수강생 전원에게 인증 코드 안내 메일을 보낼까요?')) return;
                sendPinEmail([]);
            });
        }

        var dropCancel = document.getElementById('dropoutCancel');
        if (dropCancel) dropCancel.addEventListener('click', closeDropoutModal);
        var dropSubmit = document.getElementById('dropoutSubmit');
        if (dropSubmit) dropSubmit.addEventListener('click', submitDropout);

        var radioDropout = document.getElementById('leaveActionDropout');
        var radioCancel = document.getElementById('leaveActionCancel');
        if (radioDropout) radioDropout.addEventListener('change', syncLeaveModalUi);
        if (radioCancel) radioCancel.addEventListener('change', syncLeaveModalUi);

        var modalBackdrop = document.getElementById('dropoutModal');
        if (modalBackdrop) {
            modalBackdrop.addEventListener('click', function (e) {
                if (e.target === modalBackdrop) closeDropoutModal();
            });
        }
        var erClose1 = document.getElementById('enrollResetPwdClose1');
        var erCancel = document.getElementById('enrollResetPwdCancel');
        var erDoneClose = document.getElementById('enrollResetPwdDoneClose');
        var erConfirm = document.getElementById('enrollResetPwdConfirm');
        var erCopy = document.getElementById('enrollCopyTempPwd');
        var erBackdrop = document.getElementById('enrollResetPwdModal');
        if (erClose1) erClose1.addEventListener('click', closeEnrollResetPwdModal);
        if (erCancel) erCancel.addEventListener('click', closeEnrollResetPwdModal);
        if (erDoneClose) erDoneClose.addEventListener('click', closeEnrollResetPwdModal);
        if (erConfirm) erConfirm.addEventListener('click', executeEnrollResetPwd);
        if (erCopy) erCopy.addEventListener('click', function () {
            var el = document.getElementById('enrollIssuedTempPwd');
            var text = el ? el.textContent.trim() : '';
            if (!text || !navigator.clipboard) return;
            navigator.clipboard.writeText(text).then(function () {
                erCopy.textContent = '복사됨 ✓';
                setTimeout(function () { erCopy.textContent = '복사'; }, 2000);
            });
        });
        if (erBackdrop) {
            erBackdrop.addEventListener('click', function (e) {
                if (e.target === erBackdrop) closeEnrollResetPwdModal();
            });
        }
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                var modal = document.getElementById('dropoutModal');
                if (modal && !modal.classList.contains('hidden')) closeDropoutModal();
                var rmodal = document.getElementById('enrollResetPwdModal');
                if (rmodal && !rmodal.classList.contains('hidden')) closeEnrollResetPwdModal();
            }
        });

        var searchInput = document.getElementById('enrollStudentSearch');
        if (searchInput) {
            searchInput.addEventListener('input', function () { renderCandidates(); });
            searchInput.addEventListener('keyup', function (e) { if (e.key === 'Enter') renderCandidates(); });
        }
    });
})();
