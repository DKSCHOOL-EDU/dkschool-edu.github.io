/**
 * =========================================================================
 * DKSCHOOL PRO — GOOGLE SHEETS 2-WAY CLOUD SYNC (v2.0)
 * Miễn phí 100% cho GitHub Pages & Trường THCS và THPT Đại An
 * =========================================================================
 * HƯỚNG DẪN CÀI ĐẶT (CHỈ 60 GIÂY):
 * 1. Tạo 1 file Google Sheets mới (VD: "DKSCHOOL - Bảng điểm Lớp 12").
 * 2. Vào menu Tiện ích mở rộng (Extensions) → Apps Script.
 * 3. Xóa mã mặc định, dán toàn bộ file này vào và nhấn Lưu (Ctrl+S).
 * 4. Nhấn Triển khai (Deploy) → Tùy chọn triển khai mới (New deployment).
 * 5. Chọn loại "Ứng dụng web" (Web app):
 *    - Thực thi với tư cách: Tôi (Me)
 *    - Người có quyền truy cập: Bất kỳ ai (Anyone)
 * 6. Nhấn Triển khai → Cấp quyền → Sao chép URL Web App (/exec).
 * 7. Dán URL đó vào DKSCHOOL → Quản trị / Soạn đề → Phổ điểm & Excel → "Lưu Sheets".
 * =========================================================================
 */

function getOrCreateSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  // 1. Tab Bang_Diem
  var sScore = ss.getSheetByName('Bang_Diem');
  if (!sScore) {
    sScore = ss.getActiveSheet();
    sScore.setName('Bang_Diem');
  }
  if (sScore.getLastRow() === 0) {
    var headers = ['Mã bài nộp', 'Thời gian nộp', 'Họ và tên', 'Email', 'Lớp', 'Đề thi', 'Mã phòng', 'Điểm (10)', 'Chế độ', 'Vi phạm', 'Mã xác thực'];
    sScore.appendRow(headers);
    var hr = sScore.getRange(1, 1, 1, headers.length);
    hr.setBackground('#0B1B3F').setFontColor('#FFFFFF').setFontWeight('bold').setHorizontalAlignment('center');
    sScore.setFrozenRows(1);
    sScore.setColumnWidths(1, headers.length, 130);
    sScore.setColumnWidth(3, 180);
    sScore.setColumnWidth(4, 210);
    sScore.setColumnWidth(6, 260);
  }

  // 2. Tab Thong_Ke_Lop (tự động tính bằng công thức Google Sheets)
  var sStats = ss.getSheetByName('Thong_Ke_Lop');
  if (!sStats) {
    sStats = ss.insertSheet('Thong_Ke_Lop');
    sStats.getRange('A1:B1').setValues([['CHỈ SỐ THỐNG KÊ DKSCHOOL', 'GIÁ TRỊ']])
      .setBackground('#0284C7').setFontColor('#FFFFFF').setFontWeight('bold');
    sStats.getRange('A2:B7').setValues([
      ['Tổng số bài đã nộp', '=COUNTA(Bang_Diem!A2:A)'],
      ['Điểm trung bình toàn trường', '=IFERROR(ROUND(AVERAGE(Bang_Diem!H2:H), 2), 0)'],
      ['Điểm cao nhất', '=IFERROR(MAX(Bang_Diem!H2:H), 0)'],
      ['Điểm thấp nhất', '=IFERROR(MIN(Bang_Diem!H2:H), 0)'],
      ['Số bài đạt (≥ 5,0 điểm)', '=COUNTIF(Bang_Diem!H2:H, ">=5")'],
      ['Số bài Khá / Giỏi (≥ 8,0 điểm)', '=COUNTIF(Bang_Diem!H2:H, ">=8")']
    ]);
    sStats.setColumnWidth(1, 260);
    sStats.setColumnWidth(2, 140);
  }

  // 3. Tab Cau_Hinh (đồng bộ Link phòng họp Meet/Zoom/Discord & Thông báo)
  var sCfg = ss.getSheetByName('Cau_Hinh');
  if (!sCfg) {
    sCfg = ss.insertSheet('Cau_Hinh');
    sCfg.getRange('A1:B1').setValues([['Khoá cấu hình', 'Giá trị']]).setBackground('#0B1B3F').setFontColor('#FFFFFF').setFontWeight('bold');
    sCfg.getRange('A2:B3').setValues([['meetingLink', ''], ['announcement', '']]);
    sCfg.setColumnWidth(1, 160);
    sCfg.setColumnWidth(2, 420);
  }

  return { ss: ss, sScore: sScore, sStats: sStats, sCfg: sCfg };
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : 'ping';
    var sheets = getOrCreateSheets();
    var total = Math.max(0, sheets.sScore.getLastRow() - 1);
    var cfgVals = sheets.sCfg.getRange('A2:B3').getValues();
    var meetingLink = String(cfgVals[0][1] || '');
    var announcement = String(cfgVals[1][1] || '');

    if (action === 'ping') {
      return jsonOut({ ok: true, sheetName: sheets.ss.getName(), totalSubmissions: total, meetingLink: meetingLink });
    }

    if (action === 'sync') {
      var submissions = [];
      if (total > 0) {
        var rows = sheets.sScore.getRange(2, 1, Math.min(total, 500), 11).getValues();
        for (var i = rows.length - 1; i >= 0; i--) {
          var r = rows[i];
          if (!r[0] && !r[2]) continue;
          submissions.push({
            id: String(r[0] || ('gs-' + i)),
            submittedAt: String(r[1] || ''),
            userName: String(r[2] || 'Học sinh'),
            userEmail: String(r[3] || ''),
            className: String(r[4] || '12A1'),
            examTitle: String(r[5] || ''),
            roomCode: String(r[6] || ''),
            score10: Number(r[7] || 0),
            mode: String(r[8] || '') === 'Thi thật' ? 'exam' : 'practice',
            tabSwitches: Number(r[9] || 0),
            verifyCode: String(r[10] || ''),
            submittedTs: Date.now() - (rows.length - i) * 1000
          });
        }
      }
      return jsonOut({ ok: true, sheetName: sheets.ss.getName(), totalSubmissions: total, meetingLink: meetingLink, announcement: announcement, submissions: submissions });
    }
    return jsonOut({ ok: true });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var d = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : '{}');
    var sheets = getOrCreateSheets();

    if (d.action === 'config') {
      if (typeof d.meetingLink === 'string') sheets.sCfg.getRange('B2').setValue(d.meetingLink);
      if (typeof d.announcement === 'string') sheets.sCfg.getRange('B3').setValue(d.announcement);
      return jsonOut({ ok: true });
    }

    // Chống ghi trùng theo Mã bài nộp (id)
    var subId = String(d.id || ('sub-' + new Date().getTime()));
    var lastRow = sheets.sScore.getLastRow();
    if (lastRow > 1) {
      var existingIds = sheets.sScore.getRange(2, 1, lastRow - 1, 1).getValues();
      for (var i = 0; i < existingIds.length; i++) {
        if (String(existingIds[i][0]) === subId) {
          return jsonOut({ ok: true, duplicate: true });
        }
      }
    }

    var scoreNum = Number(d.score10 || 0);
    var violNum = Number(d.tabSwitches || 0);
    sheets.sScore.appendRow([
      subId,
      d.submittedAt || new Date().toLocaleString('vi-VN'),
      d.name || 'Học sinh',
      d.email || '',
      d.className || '12A1',
      d.examTitle || '',
      d.roomCode || 'Tự do',
      scoreNum,
      d.mode || 'Tự luyện',
      violNum,
      d.verifyCode || ''
    ]);

    // Tô màu điểm & cảnh báo vi phạm tự động
    var newRowIdx = sheets.sScore.getLastRow();
    var scoreCell = sheets.sScore.getRange(newRowIdx, 8);
    scoreCell.setNumberFormat('0.00').setFontWeight('bold').setHorizontalAlignment('center');
    if (scoreNum >= 8) scoreCell.setBackground('#ECFDF5').setFontColor('#047857');
    else if (scoreNum < 5) scoreCell.setBackground('#FFF1F2').setFontColor('#BE123C');

    if (violNum > 0) {
      sheets.sScore.getRange(newRowIdx, 10).setBackground('#FEF3C7').setFontColor('#B45309').setFontWeight('bold');
    }

    return jsonOut({ ok: true, row: newRowIdx });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}
