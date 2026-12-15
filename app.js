(function () {
      'use strict';

      // =========================================================
      // 0. CẤU HÌNH ĐÁM MÂY FIREBASE (DÁN MÃ CỦA BẠN ĐỂ LƯU VĨNH VIỄN)
      // Khi để trống apiKey, web tự chạy chế độ cục bộ (Local).
      // Khi dán đủ thông số Firebase, toàn bộ tài khoản, đề thi & diễn đàn
      // sẽ lưu trên máy chủ Google Cloud Firestore (không mất khi cập nhật web).
      // =========================================================
      const FIREBASE_CONFIG = (() => {
        const inlineCfg = {
          apiKey: '',
          authDomain: '',
          projectId: '',
          storageBucket: '',
          messagingSenderId: '',
          appId: ''
        };
        if (inlineCfg.apiKey && inlineCfg.projectId) return inlineCfg;
        try {
          const saved = JSON.parse(localStorage.getItem('dkschool_firebase_cfg_v1') || 'null');
          if (saved && saved.apiKey && saved.projectId) return { ...inlineCfg, ...saved };
        } catch (e) {}
        return inlineCfg;
      })();
      // Email tài khoản Quản trị viên gốc trên Firebase (tự nhận quyền Admin khi đăng ký/đăng nhập)
      const CLOUD_ADMIN_EMAILS = ['truongkhanhdkschool@gmail.com', 'myduyendkschool@gmail.com'];

      const cloud = {
        enabled: Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId),
        ready: false,
        auth: null,
        db: null,
        secondaryAuth: null,
        sdk: null,
        unsubSession: null,
        claimingSessionToken: null
      };

      // Tự động kết nối Backend Node.js + MySQL khi chạy trên Vibe Hosting
      const mysqlApi = {
        ready: false,
        async post(path, body) {
          if (!this.ready) return null;
          try {
            const res = await fetch(path, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body)
            });
            return res.ok ? await res.json() : null;
          } catch (e) {
            return null;
          }
        },
        async del(path) {
          if (!this.ready) return null;
          try {
            const res = await fetch(path, { method: 'DELETE', credentials: 'same-origin' });
            return res.ok ? await res.json() : null;
          } catch (e) {
            return null;
          }
        },
        async login(email, passwordHash) {
          return this.post('/api/auth/login', { email, passwordHash });
        },
        async register(account) {
          return this.post('/api/auth/register', { account });
        },
        async logout() {
          return this.post('/api/auth/logout', {});
        }
      };

      async function initMySqlBackend() {
        if (location.protocol === 'file:' || location.hostname.endsWith('.github.io')) return;
        try {
          const res = await fetch('/api/health', { cache: 'no-store' });
          if (!res.ok) return;
          const info = await res.json();
          if (!info || !info.ok) return;
          mysqlApi.ready = true; if (typeof updateSyncStatusBadge === 'function') updateSyncStatusBadge();
          
          const bootRes = await fetch('/api/bootstrap', { cache: 'no-store', credentials: 'same-origin' });
          if (bootRes.ok) {
            const data = await bootRes.json();
            if (Array.isArray(data.accounts) && data.accounts.length) {
              const byId = new Map();
              state.accounts.forEach(a => byId.set(a.id, a));
              data.accounts.forEach(a => byId.set(a.id, a));
              state.accounts = Array.from(byId.values());
              safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
            } else {
              // Seed initial accounts to MySQL on first run
              mysqlApi.post('/api/accounts/bulk', { accounts: state.accounts });
            }
            if (Array.isArray(data.exams)) {
              state.customExams = data.exams;
              safeSet(STORAGE_KEYS.CUSTOM_EXAMS, state.customExams);
            }
            if (Array.isArray(data.submissions)) {
              const subMap = new Map();
              (state.history || []).forEach(h => { if (h && h.id) subMap.set(h.id, h); });
              data.submissions.forEach(s => { if (s && s.id) subMap.set(s.id, s); });
              state.history = Array.from(subMap.values()).sort((a, b) => (b.submittedTs || 0) - (a.submittedTs || 0));
              safeSet(STORAGE_KEYS.HISTORY, state.history.slice(0, 200));
            }
            if (Array.isArray(data.materials)) {
              state.materials = data.materials;
              safeSet(STORAGE_KEYS.MATERIALS, state.materials);
            }
            if (Array.isArray(data.forumPosts)) {
              state.forumPosts = data.forumPosts;
              safeSet(STORAGE_KEYS.FORUM, state.forumPosts);
            }
            if (data.announcement !== undefined && data.announcement !== null) {
              state.announcement = data.announcement;
              safeSet(STORAGE_KEYS.ANNOUNCEMENT, state.announcement);
            }
            if (typeof data.meetingLink === 'string' && data.meetingLink !== state.meetingLink) {
              state.meetingLink = data.meetingLink;
              try { localStorage.setItem(STORAGE_KEYS.MEETING_LINK, JSON.stringify(data.meetingLink)); } catch {}
            }
            if (Array.isArray(data.classes) && data.classes.length) {
              state.classes = data.classes;
              try { localStorage.setItem(STORAGE_KEYS.CLASSES, JSON.stringify(data.classes)); } catch {}
            }
            if (Array.isArray(data.examRooms) && data.examRooms.length) {
              state.examRooms = data.examRooms;
              try { localStorage.setItem(STORAGE_KEYS.ROOMS, JSON.stringify(data.examRooms)); } catch {}
            }
            render();
          }
        } catch (e) {}
      }

      // =========================================================
      // 1. STORAGE, SEED ACCOUNTS & CLEAN EMPTY EXAM BANK
      // =========================================================
      const STORAGE_KEYS = {
        USER: 'dkschool_user_v3',
        ACCOUNTS: 'dkschool_accounts_v3',
        CUSTOM_EXAMS: 'dkschool_custom_exams_v3',
        MISTAKES: 'dkschool_mistakes_v3',
        HISTORY: 'dkschool_history_v3',
        BOOKMARKS: 'dkschool_bookmarks_v3',
        FORUM: 'dkschool_forum_v3',
        ANNOUNCEMENT: 'dkschool_announcement_v3',
        TEACHER_DRAFT: 'dkschool_teacher_draft_v3',
        EXAM_AUTOSAVE: 'dkschool_exam_autosave_v3',
        TOPIC_STATS: 'dkschool_topic_stats_v3',
        ACTIVE_SESSIONS: 'dkschool_active_sessions_v3',
        THEME: 'dkschool_theme_v3',
        MATERIALS: 'dkschool_materials_v1',
        CLASSES: 'dkschool_classes_v1',
        ROOMS: 'dkschool_exam_rooms_v1',
        MEETING_LINK: 'dkschool_meeting_link_v1',
        SHEET_WEBHOOK_URL: 'dkschool_sheet_webhook_v1'
      };

      const SEED_ACCOUNTS = [{"id":"acc-admin-01","name":"Phạm Lê Trường Khánh","email":"truongkhanhdkschool@gmail.com","passwordHash":"1d4993a13eadaac89d3b0f431e288fe20b1d1d09aa03f172a1a6e92bd101d8d1","role":"admin","position":"Quản trị viên","combo":"ALL","subject":"Toàn hệ thống","dob":"2009-10-09","gender":"Nam","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","facebook":"https://www.facebook.com/share/1FZSbZAneH/","bio":"aim HCMUE","avatar":"data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBAUEBAYFBQUGBgYHCQ4JCQgICRINDQoOFRIWFhUSFBQXGiEcFxgfGRQUHScdHyIjJSUlFhwpLCgkKyEkJST/2wBDAQYGBgkICREJCREkGBQYJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCT/wAARCAEAAQADASIAAhEBAxEB/8QAHQAAAgIDAQEBAAAAAAAAAAAABAUDBgECBwAICf/EAEQQAAEDAwIEAwUGBAQEBQUAAAECAwQABREGIQcSMUETUWEUIjJxgQgjQlKRsRViodEzQ3LBFiSColNjkrLhc4OT8PH/xAAbAQACAwEBAQAAAAAAAAAAAAACAwABBAUGB//EACkRAAIDAAICAQQCAgMBAAAAAAABAgMREiEEMUEFE1FxImEyoVKx0fD/2gAMAwEAAhEDEQA/APp7NZBrWvU7Dmab5r1a5rYHNQtMyKyK1rNCxqZlXSgHvjNHnegpPx/SrQm/0SR/gNfLn2meJUjUV5b4eafeK221gz1tnZa+yCfJPU+tdj4xcSG+GmiJdxQpP8RkZjwkHu4R8XySN6+X9AWF9tD18uJU5OmkrCl/EAdyT6mm11/clxCqSUeb+B7p2wx9P25ERkAqG7i8brV501FYHWsrWltJUpQSkdSTgCuxGKisQDbk9Z41kUguevbBa8pclh5wfhZHN/XpStHFWzqXgx5QT58ooJXVp9sJVyfpF0zioZUKPPZUxKZQ82rqlQzQNt1Db7xFXJhveIltJUtOPeT9KlYubkqzIusO3Tpba1FCUMNFRKhVSthnb6IoS3pEcBi9aPV7Rpm4PeEk5XbpCudl1PcAHoaxdZ2rNZEruVycs8FR923wTy4H8yu5pe/qe/x1Hm0ddUoHcoP9qFc4jMRiEz7TcIZ6Hnb2rnujwpWc2lpr+55CjxHFo0xbrIVLisnxV/E6tXMtX1NNBkbGlFp1fZ7wtLceSA4TgIWOUmj13SD7YYYkt+0AZLedwK6UJQS/j6MklJvWEmsJFIrlrayWp5TL8wFxOxSgc2KmtWsbHdFhticgLPRLnuk/rU+7D1pXCX4M6pmSYlubRFd8FyS+hjxcfAFHBNa3fQE+1w1S9P3Wa7OSPebkOc6Xfl5GgWIETU+pp8K9XB5gRlIMWMlzkCx+b1q5Kucq5vG3WFIeeawl2Q5/ht49e5rzf1PzZxt/g8SNvj0TnkILWyly7RcdIu2iW7dZMtU50NSWXTlIUR+H5Uxv0hy3yokkJT4JVyrX3B7U6u3DS73tDDj+o1JksL8Rr7rKUqqpTn7rElP6X1K0gS3EFUaSgYQ/jofnT/pf1KFidblsjR5n02+lKc10TxJPLeOZOyHF4/WrLVGszxfcYSc+IhYQrzBBq+EV34Po5Uka1znilanIz8W+xcocQoJWpPUEbpNdGO1A3y2N3m1yISxnxEED0Pag8ivnBouuXGR9A8Gtct6/0Fb7oVgym0BiSnO4cTsf161eK+RPsoatc0/rWdpOYspanpPhpJ6PI/uK+u81xf2VbHjLCSvV7NYogdM1kVrms1C9N6yK0FbULGRZk0ru9wiWtlcqdJZjR0DKnXVhKR9TXr7qmx6ZYS9ebtCt7avhMh0I5vkD1r5p1E5M+0jxgXpm33RaNJ2pPiLdYV7riRgFY81KJwM9BVbgX2vudFb49cQrBrHXltDM726z2xvH3IylxwnJ/wBhUVr1tYrkQ0zKDK+gQ6OX/wCK+qNMcHtDaShojW7TcAlIwp6Q0HXF+pUrNLNZcAtBayjuB6ysW+WrdMuCkNLSfPA2P1FMq8mVfpD3QmkvwcBmSmYEVyU+sIabTzFXpWdB8ItUcZ1JulykOWPS/N93gfeyk+aR5ep2rrWn/s125jTr9l1FdXrokyEradbHIUtJIPIc+fQ10rU0iPpjRk92PJbtTMKGoMupQCljCcJwnoewxTL/ACnYkokqp4vs4Az9nayzNRKgluNp6yxM8vtLyXJ05IOC4cnCEHtV8tnCfgq0gQGmrROf+E+LMC3Cf1rkmldOau4/Xr2+63AtxIbYjuT/AAwkqT15ABjKt6tOpeDvC/SyPZLhqO4MXEJz7jgW4D5lIG1I+13hsUC8W77P+kNNTZVzsMZ5p51spLDjpW3jrgA16JAjWtlMWLHbjst9ENp5QPpVV4WcS3dOaij6Tud5F5tMs8kG4OJKXGldm1g+ddB1Eyhi7PoSMJJCgPnSbYuPTDisYu5j50JMt8SegtSorD6D1DiAoH9aJPSvNp8RxKB1UQKRoRVXvs82XVtyjS0Q2rRCaVzuPRSUuPn8oHRI9afOcDuGWmZMufclBKpQxmbM5eQfy7g0x4pcRxw8s0S1WpDbl6mp5I6FHZpPdxXyrjcfTejtRSvaNY63uky5PHLi20HwUHyCjnb1xitddcpIXhZrjwG0nKdXedC6it6JTGXFMSnUPMrHcEnoPnTlPA7THFLSCJcqxM6dviOZv2q3keE4sdFgDZSDVT1H9m9+Pa13fRV4XOYLZX4C1DLqf5VJ2PyNWX7Omu7xebivTlwmxo8e2RihqCGAlayDurPp3HrROGLUwZR6OB3HTk60DUOntR2yS9cLO0pUaalKgAEn83cEbiuwcNrcxE0bayyEkusJcWofiUeua+i75Y4l+tU63SmkKbmMLYWSkZwoYr5h0A9J0feZ/D++qLc23uERCvYPM9inz2rj/V4Tsp1fB0/otkIXZL5LpPRLTGxBQlTyjj3j8I865rxX00XbGZ7908S6QvvmUAdu4FdZUtLYyohI9aTv6ft8lyQ48z4ynwQfEOQM7bV53xbnTYpHpvKpVtcoP5ODaflplXOJJGAiWlLh9FjrXR8EHeuPRrojTd0kW6RHWUQpa0pcH4BnpXW4spufEaktKCkOJCgRX07xLVOGo+aeRW4SxmV9awDg5rZfWtK2CDmWrXJOitdwdSW/LZDqZCSPzJO4+tfcumr0xqOwW+8R1AtTWEPDHbI3H618f8RrP/FNPOOIGXox8VPy711T7I+tzd9Ky9MSXCp+1q52QTuWldvoa4vkw4WP+xti51qXyj6DrBNYr25pWiDIOazWorarLTMg0u1NfmNM6euN6kDmagx1vqA/FyjOPrTCqHxnvKLfo5+3PWe5XJi7hUFwwUBSmAobLIqmMh28OQcKuFx4+PzOIOv5cqVGekKahw21lCeVJ8+yR0AHka7Zw84M6a4ZXW6XCwiSg3BKEFt1fMlpKd8J77nzqTgzohfD7QMGxrnidyKW8HQ3yYCzzcuPSrxSTopYer1er1Qs9XIPtQTX4/DlEdkkJlTWm3Md04Jx+oFdZelssnC14PlVW4i6Zi8QtJzLGH0tPrw6wtQ+FxJyD/t9auLSfYai/eCu2xW+F/B5KoDKA/Fgh0nHxPLA3Pnuf6VwDW3EOxydDN2QWx7/AImLoefuSgMrySSrm6nPTHavoi1vI1Zo57TNwKWLuxGEeRHX7p50jZYHdJwDkVwzX/C03OS2sJ/h09pIbUlafcUB/wDvWtVEVJvfYcFpyyx3GTJcWyt1Sltp8dpfdKkbjevrK6zPHRFmvqCfFiNOKUTgAlIJrlHDrgqXZK23VGS46OVb/KQhlGd8eZNdS128bbeoloatyZaHY4U2hSgkFKNsDPU7dKDzmuhqjykor2JzqS1cxT7Yjyzg4/WnViU1MuERTa0rQpY3ByDVfkXaPy+BG0/LdkdCyWAkD5qO1NOHDztzvjsMwEQVQsOuJSrnTuemR0PpXPTTfQyVUlFtrCiavvdmhcYLledWxHZVrhOIhIQlPMEDkyCR3GT0rk+s9WQLhrCfOsDCo1pccBZYUnGE99u2Tk4r6A4scNjcbncpbqV+xXHkWHUdWnQMbj6Zrj0LgxKRPSqZOYVEQrmPIDzLHl6V2aILFJCYLVqOtfZ21DKTKl2F5SzGcZ9qYSr/ACzkcwHoc5pdf7N/wz9pmySLcjwm7pyurQgYG4KV/rjNXzhvp5u1uvX2U2iKw2x4LbjmE+73Py2FT22wN6p4hJ1vJaUzDt7Ji2/xBgvZ6uY8tzis1zSm8Fy6kdFFc34v8H4vEWI1PgvC36igjmiTU7ZxvyL9P2roiZDSjhLiSfnUlZumLWxenyHF1JPtt9Fh4hIetlzj4DfOMMv+SgrpvXRGH0OoSpC0rSdwpJyDXWtX6F09rq3GBf7YzMa/ApQwts+aVdQa47K+y/c4DqmtN6+uMG3ryPZ32/EKAewORXI8n6TGb5VvDt+L9ZlCPG1aVDhfoSBxGvHE22PhCmXlISw8RkNPZJCgapupOHvEDg9H8eStmdbGVfeeCSoIB74O4FfWXDLhpauGNhNrty3JDry/Fkynfjfc8z5D0pRxRgPags94tkZCS87FUy2FdCoiuxU5VpYziWtWSb/JwGzXJm921mcxnkcTnB7HuKIVtSHh7BNptbtqfebXLjuq8VpKs+Gc9KsryAO1egps5wTOXOPGWAjqEvNLQsZSoFJB7iqdwVvZ4f8AGmPGec5IspxUNzfblXuk/rirmRjNcu4lR3LXfoV4j5So8qgofnScisvnQ2PL8DKe9i/k/QDFe6VmsGucZz1ezWKyKtEZtXMuL0wIvOlYUfUNxts6TMIbixEhSZKBgqK89APP1rphODXCuNM9Ni4y8P7rLPLCWl2KVq+FK1HGf+4VUvQ6j/NHXbXfRDZDDzalIT8JT1HpTqBdWbgpaWwoFO/vd6qCgSdqIgTnbe94iADkYKT3FBhv0s16vMLT9rk3S4veDEioLjq8Z5Uj0qeHMYuERmXFdS6w8gONrSchSSMg1U9TTGdS2aTaX4/LHlNqadyckgjFcV03xMvvAxa9LapiSploaUfYZ7SebDfZJz5VWBH0XMguLdU4gc3NvioGbe+pxKlJCQDnc1wi/faj/iUU2/SEOTIuL/uJffa5UM5/EflS+3/aO19aLam1TdKt3e4pTyNz2lHkdPZSgB1/SluK0crpKOH0XdmLMhTM66iI0plaQ0+8oIKVE7AK26+VCS9SaYdcuTMybBUq1cntvjYxH5vh5ifOvnK22i86isVwa1fPkSJN1lomvIS5swpJylKewx6VbCw063c0OISsXZCUTeYZ8cJGBn6VfLBaTO9RfZywhcXwiyoAoLeOUjzGKXak09bb/C5LgOTwT4jchKuVbKvzBXavmuFprXelgqPo7XMiHbycpiTAXA16JO/7VvJ0PrDVoCNY6+uUyP3jRPu0KHr/APyo2n7LSknqHl74g6agX57T12120zGY5QqVCb51vZ6pKhkJx3Irtuirbp+DY2XdOKadhSQHRISrnL2fxFXc1xWzcLtH2iA9Dj2VhSZDZbdcd99xQPX3juPpVbsbHFDg1JkxNItN6h084orajPqypn0xkEH5bGhiop9DrbbJr+TPqpxtDyChxCVpVsUqGQaXjTVnS54gt0bm655K4RDuHFzUFskT7jeUWeZIks+FCaACGGEqBXuM+8RtitNdP8SYAt19sl8eusq2SXXlQ+XkDzSz8GB8WBtj9KNTz0xCjLD6DlWuFOQ2iTGaeQ2cpStOUg/LpQN0adDycJPhBICQkbCuIRftg2yKylq+aRvUSYkYdQhI5Qr05sGo3/tdiTl+06Fu0iEyOeQ+4cBCO52GP61H2gq5uEuR2tplxeyUKP0p5HQptpKVnKgNzSTS+tbRquyRbvBkJ9nkthacnp6fMUc/foLBADhcJ/IM4qoxwu21zGNeoEXuAUFSXwSBnkHxfpSh6/ynHSWilCQdhjP60QrR9MmsQWvEfVypJwMDOTVTuc5E+cXW0FKcADPU1X9c8SrNpxyK3fLglt2Q4EMsIGVZO2cDt60yQQcEbg7irwh848UYqeGGslXG1WiWLdNPPKfWeZta1HJCT2x5GmdtusO+QkTYTocaWPqk+R9a6Zrhh6dNYt14mWZnSs1ssyESzyuqcPQoJ6EbV87X6y3bgjrIxHyuRZpZ5mXRul1s9CP5hWzxvI4PjL0Z7YKX7L64MZqocR7d7fpx11KcrjqDg+XerY1KZnR0SY6wtpwcyVDuKW3WXbzHehypTCC6goKVLGdxXRt4yjhlhqkfYNer1erjCj1ZFYr1WimbVSuK/DSDxQ0yq1SHTGlNL8aJJAyWnMfsehq6ZrFFmkUnF6j5acd49aBjm1fw9q7xoyCESwhLvuAdc5B6eYzR+j/tMWR20ob1W3IjXJolDi2Wsocx3x2PpX0BKdDjyvIbVT5XBXQGoLmu43DTMN59R5lqBUgLPqEkA0Dh+B8PO7ySKTpHjU3xB1euzWK0yE29DDi3Jro95CgPdOBsN/OgpdsuEC1tx7/cF3CUhS8uKyUlJUSnr6V1tnT1m0vEXEsltjQIw6NRmwjmPqep+tc21mpxcgoWOXPvBOc4oLFiDh5POfXoozzbTaylpCUJ/lSBTmxxSo8xG370rcR7+fOrTbGPBjJGNyKypHRb6Dmk4olAqBvtRLYqw0TNCi20mhUbb0YwuoMiglsGp0KqFC6kBxVhYSYrRYNbc4xUa3R51CYDvMtOqJW2hf8AqSD+9QPxWXozkZbaSy4goUgDAKSMEUStYqIqBq0BJHKoeldfcNpL40RNj3C0OqKxb5agC2T2GdvqCK1k3LjbqZz2ZYhafjZ991Ck5x6YJJrqhxWO1FzwU4optqlv6EvVz1PfLlIuDLrDEcpGwQBhKlkH132pnqfhtddRR2LhpjWc2DzhSkEOFTa0KOeoNY1BBamMPRZCA4w8goWk9wRXM7Tq/WfCBxcRqOu96eCyW0nJU0ny23H7UakKLxpPgIi23pq+aovT1+msqCmg4TyJI6E5611wCuCq+1E5P+4tGkpL0xWyUKcyAfUAZoBz7QPEG287Nw0g2X1boPgrAA+nWr0g4+1VKaTp2zxg4n2hUlS0oB3wBjP61fp/DgcReDtqtV2TyXNEFtbLyh7zboTtn0O2a5joDhprDi5q1nV2t2nY1tjrC22HUlBcAOQhKT0T5k12ri9xCHDTSftkdlLk2QsR4jR6c2OuPIUSX5Ml8m5JQ9nyNbpOpdN3B7RDjC2rg5JTGb5/8sk4yPQ9a+mLX9kbSBsQavUq4TLu6jLkxLxSELP5U+Q9aTcOfs/XTU12t/EDWt9eXc1PJleyoQDsN0hSu3yFfSNU5t9aaorACvGvb1EiUy4soS4lSh1AouRzVBskr1Qc7q5hQleG0pyRjcmp+nWopElW17PVDLe8JpRzv0FSmltxe5lhAOw60xGecsQITk0zYAYjcx6kZNARmy86B26mi5rmMIHbc0RnX5F8tCnEnlOCe9c011EEUqeG4KeUep866eo7VSeIMVTlodUMAN++o+QoJLrB1M8Zytlrx5DbYG5UBVtbASnA7VX9PM+PJcfI91sbepNbS7i7clKRDkGPAQSlyS2fvHlA4KW/Idiv6DzrK1h26patG0m9QYDnhPyUh7GfCSCtzH+kZNCL1iwgnlgXNQHf2fAP6nNKuZuM34EFgNJPxcnVR81HqT8681a5Unc+6PU0JoWjmPra2uOBtxwx1qOAmQktkn0zsaexrmysbLFVE6bU6gocKXEnqkjIP0NDJtsvThL8dTj0FO7sfdSmh3UjuQO6f08qoZHTo7EoL6HNEh0+dVu2SPEbQ4hYWhaQpKgchQO4Ipul04qtHJBT0kIzk0lumqYVtKUPOkur+BpCSpa/kkb/AF6UPf7i8h1qDDCVTZAJRzbpaQOrih5DIGO5IFLYlgaiEnmceeXu6+4crdPmT/sNhUTAlvwbPauuLp+4tzbST3kP4P8A6Ug/vWjGpb2lQLkOA4nv4UlST/3JxTBFraPxIBrR20s5ykcvyNFotxZvC1hFdeRGmtvQH3FcqEyEgJWf5VjKT8s59KfBwEbVVHrcHWlsPNoeaVspCwClXzBoaJPkaYfYjSHHXbY8oNtvOK5lRlk+6hRPVB6AncHAPUVPYD0tFxZ8ZgkdRVPl5BPUGrohfOMH61Wb9DMaQVAe45uKjWoW+nojYaaZe8RLaEqJ3ISATXV9KT4So7RkuMpB6FzH+9cvQwpw+6knFWe1xS7ZXVEHmYWCQfI0MOmSxridphvx3Gx4T7Khj8Kwa4V9qdfs8vRcuQCu3NTz4+Omcjr9KPZHJgoJSRuMVd9VaEtnE3R4gTiUokIS426ke804B8Q+tavg58XxnpZdMXphqKllxwBkjnac7YNWRiQ1JRzsuJcT5pNfKuln9S8J+JFv0Lf70Lla5zJMVavwflGT06YxXd4kt+CoqYcKM9R2NDhuUk1pY7i8YkJ147FKcD5npVOuT0i2wPFZJ5tuYj+tX+VGblMqacGUq/oaqVxiFJXGkJ2/cVncmHXCKA7L4kiWy8ZK0pyFEk9R5Vb1EEVX7bFCn220JASny7CrArb5UdbE+VmdET7gaaUs9qSKWVrKj3o65PZIbHzNBNo51gfrWuJxJrXgdBQGmlOq2z+1DPO+I4VedSyHwEciaG2G5NTngUaJM8VbVTuJDqm9PrQnbxlpQT6df9qtq1oAyVAD51SuIsht+PDgIUFLdd5tuw86qU1gyHjtM51LQtq2RbUwtTUi5rUFuIOFNtAZWoeuMAeqqLMBpCG2W0JbZaSENtp2CUjoBWhw9qiUQPciw2m2/TnUon/2popzbeskpdncprxI8ww23jCQKMaUkHfApNLuSIidzv5UG3dnZS+VoH0JofZpxRLel5lA95aB8zWHFNuYUhQPqK53JlrMpftPO4BkBPNjB7f1p9phbqGhzodKVrAHkBVtdFKWsZ2I/wAPuMu1YAZSBIjJG3K2okKT8grP0UKtLScpBIxnvVNvcR9y/wBnTFkKjKdD7TrqPj8IBKyEnsSQN+29O3NPx2ID8iLJuDEhDKyl1MpajkJJ3CiUq+ooQ/gHtC/bfabuohRluqSyfysIJSgD54Ur/qot2S3HSVuKASN6h04zyabtKSlCT7GySEdAeQHaoLqFFbzK2FKSpvCVJ7bVF7I+kbDU0FXupWc+oqT+JsubhYwao73O2PCW2AQrOcb/AC+VMmIn/IocDpSs52HaiaFqZZhJQvoc1rJYj3CM7FkIDjLqShaT3BquxnZDawFKKk5708irKgKrcCcdRtpSa+9b1RpjhclwXVRXlnqsp+FX/UkpP1NMrtFE2CsAZWgc6aSWweDqS7IGwdajPEY/FhSc/okfpViaXjrVpiZRKrb3jHkBYq9aaEa4vusIbDftLRbWkdM9QapMtgxLi4jHuc2U/I1YNOylRbhGcSrACwCe3WiTEyj0RKZVHeW0vIUhRSQfSuj8PZvtNrciE5VHXkf6T/8AOaQaj01Kl3N6Xa225LLvvENOJJB7jGak0Ui42i/Jalw5DLUhJbJUg4z1G9ORgkskY4v8G4vE+LEfamLtt3gEmNKQM7flPpmqlZOC/EWS6xG1LrxxVtYUD4cTIccx0BVXeMV7FXgxTaWIKpJeUeO/gJzyjGaKjTkPuhKTjPmayY6nXlqJATnvWBM3LoDs8RTCVuq/FsPSjlhWObBxUjRQcNpI5U+tTkJUMbGtMDPYuQmeiB5RUTgmoFsGMnmO5OwxTGQjwdz0oB+XgEdhTORmVS3sXzHkxmFyHVBDaBlS1HAAqny+JNujLKfCeeQD8aAAP69ah4j3yF/DkMJntLcDuVMoWCT6kCudxGjeblFgtg8riwXCPwoG5J+lDjY7VHo7Ki4ibHQtoYDqQoZ6gHeqPfpC5l/fdVnkjJDKfnjc1aZutrNZmfDDkZvkTyhLaedWBVEjz1XFt6WckPOqKc9cZqT6QVa1ixkFvUktJG0iI0tJ8yhSkn/3Jo91oqGO9DXaOtr2e5stqcchFSlIT1W0oYWB5nGFD1TTRjwpLSHmVpcacSFIWnooHoaznTriV9+0+M7laqmZsqUEKQvlI71YUQkq7VKi3p71NHcU/YiYsUUu+ItoPL81CnkeL4aQSMAdqKaiJT0TUdzmMWyG5JfJCEDokZUonokDuSdgKvRbil6EbpTK1cwhIyIMRS1HyU6oAD/0oVVrZSlTJSoZSRgj0qtWSI6yHZUtITNmL8V8A5CNsJQPRKcD55PerGzsgb1TZEuhDpVfJaEwF4DtucXCWkduQ+6fqkpP1ps6wHU57+dKLoTZLkq7IT/yj4SicEj4MbJe+QGyvTB7U+jqS4gFJCkqGQQcgg96rSexHIgNk/espWPUVCIMYDZvH1qyuRwR0odUJBOeUVehxivkQGGlSsJTt6UUzGCB03pqYiE9AKW3iaqAylqOgOzpBLcZo/iX5n+VPUny+YqtLklgus6PaLxeJgUSjxG4ifL7tPvf9yyPpTke7UdttyLXBaipUV8oytZ6rWTlSj8ySan5c1eiJLoU6hbw6w8B8aMH5iprMorcawCo5zgelSXlku2/mHVtWfpQljmOw5LbzKgHGlcycjIpiM0+jeStXtLjjS1NkqJygkYq1T75eGbLbbnBnvNhSSy8AcjnHcg+dDWW+s6gufsN1tFvWpaVcjrSS2oqAyAcHvWw1FpsW2RaHodxhoU7z5Cg7yLG23Q06JzbCJniLqRjYy2nR/O0P9qIHFC/jqiGf/tH+9L27XY5YzG1Ewk9kyGVINbjSyFf4d6tCx/9fH7ijFJs6jdHILSWlQ1IDgVnLZ7UIq6OOqGVHbyNUi3agfD4Zkt9e/lVhgSEvOpUVAJ6kk4wKyKGnamlFDl17w0jKjmozdnW8FLhyOlVi+a0t0V5TbbhkLTthvp+tVG660uElKkxymMg90bq/WtUK2c+y1adOl6sdabPtD0dtOPxYH71y7WuprhfJio7F0bjQE7ENglTh8zjG1ViRKeeWpbrq3FHqpSsmgnpCulNUBDsbDyu3stpT7M28tP+YsYyfPAod67qSFJbKWknqGxyg/pS1a1E0M4VDNXxwpSbJH5inFcoPU1eIEcR4bLQ25UjPz71Q7W0qVdGGwCRzgn5CuipIrNazf40dJUJzig0W6VaXFu25oSIriityHzcpQo9VNE7DPUpOB5EUc2rei2lZrMdWEeiCJd7fIV4YkJaeHVl/wC7cT/0qwf0pjltKeZTiAkdyoAVo5GYlN8khlp9H5XEBQ/rULem7KlYWLTAChsD4Cf7VQeM0ev8JKizCK7hIH+VEwvB/mV8KR8zS9MCS/JTPuy21PN5LEdo5aj+uT8S8fi2x0AHWn6koabCG0pQgdEpGAPoKUT3vvA2Op61WguP5MsHxHB86bto+7qsXS+QtM21U+csBCSEoRkAuLPRIzS+2cWLe9JbblNNIiugYkMqcUEequZABSD1UkkCrwBtLotz4wTnH1pVGgzLOom0Ft6JuowHVcoSf/KX+H/SdvLFN5ASsApIUCMgg5BFDsueG5ynaqLSN29SQUkNzRIt7uM8spopH0WMpP0Nbqv9m94/xSGeXqEuhRH0G9HMOZTjO3lUwSlJylKQfMDFQLGJV3V6WOS1wXXidvHkJLLKfXf3lfJI+orEG0eyuLlSXjKnODC31J5cD8iE/hT6d+pJpy5vudzQ7hFWFxBVitNhW7iqhKqpATiefR40V1ofiScVWbQpRcIUfhOKszbmFjNVwtGLeXWk7JWcj0702JisQzYDlvubMthSXfAdC1BB94YO4IojWMFES+OqbH3MgB9v5K3/AHqV9uJP5EvExpWByPo6n5+dCXJ6ex4bV4SZLKPdakIPQeWf9jWqMdRy7YipPu9NhWef5VOYjL28eQk/yue6f16Vj+GyPJv/APKn+9FxZn0tOqZdss81TcWWieR3b/CfInp+lU+6ahmzUFrxC21/4aTsfn51s82nHal7zYyaKNWGmzyXIG8ZSepohp/mGCaDfSRmomn+RWDTUsMzejBxkKBI60E7GNGNOcw61hw1ZBaqMRmt4toenPpaQkkqOwAyTRrDK5b6I8dBddWcJSO5rotj081Z4wyErkKHvuf7D0pU5D6oaVFqxpsgSjlSHFjKiP70SlRyKaamIbS3sMqOBSNC81hm+zr0RwYtGjGj0pH/ABJDb3gNNuSXxgltoA8gPdROyfrThp5BUUJWkrT1SDuPmKUzchg0anCtqDbXU3PgVQRrJd5Uk0nA53FLPUmjpS/u1H0pVImNRWit1YQkdzVFYVviPYJF7t0J6K2p8wny6tnGQtBGDsNzj03wTiqAvUl7mRRbbgVqS992hCVlwunPurCTu2AMjCAMjbvXWoF5ZlrJYcCkinLchr4+RHP+blGf1o1LAZUcu9BdNsyIWn4UeS0GXEoJ8IZ+6SSSlG/kCBR6khQyOtKrnfGYKfEeWAn96mt93YnIC2VFST57ULYXHEOIruwo5CwetKGV7n50e2vaqKRO4oHoaGdPlW/PmgZtxixXENvPttLc+DxDgKPz6VZZs4aHWrrQpuLrTyWJ8bwSs8qHm1c7Sz2GcZSfQ/rUri8VCn2eLo65oCcUpmNP7dMGpXHeU0pvkktwS4nOUkUcWY7UOZchtUNRJAUkZSfWtbZqZaEeE8lLrZ6hW9Uj+Jvvt8odJHlREJ8g4VWutnNt7L17Dbrl70R0RXT+BW6D/ahFWG6JUQGEqAPUKGDVf9oUjCkqIx60QnUchpISXXdvI1qRkxEaZZxg1o9IBoxVuZcTll4kefWgnrbKKylptbp8kIJP9KtyFJaDOqBFBPDlPNRciM/FOH2nGleS0lP70K4QoYquSC4sjROUg4oj2hTgyTQC2iFZq1aGsartPDzqcxoxClZGyldh/vQykMhHWWzRenRbogmyEZlPDIB/y0+XzNWVzZFbdNgK1eUENlR7VmkzfCOeim6sdBcZR5E0kbVvU95me1zV/lQTigUOb1mkbqUTmM6shlhYjMLJW8ts4cWSegPbPdXXypnBjRoTXhx2UNJ6nlG6j5k9SfU0C05RbblLZrihm0v1qfnzQDbtTeLtVBMxK3QoelVy4siU34azt5VYHF5BpXJjoWok7VCISwoSIbhLAx500RKWBg1tHjDnwKK9jSCDioGpYJp0NuctJeSVAHYUdBZaho5WxgeVGOxgQO1aswklQJNQFsZQ8qRk96NQcUKwkJAHlUwXg1BZMpW1Dv8AhvIU06lK0KGFIUAQfmDWy17UK65iq0ICjwv4etbbLpMMjKGV7+EfJJ/L6Hp222rzznrWzrlBuuHNWVhh5zrSq6Euwnm/NJox1e9CSEhaFDOMgiiizNZHopsWUplW5yO9N476V4I2NKpNvfjKPO2SPzJ3FasPlsgZrZW0c2yBZkucycVE6N6EjS9hk0Qp4K71pTM3E6vA0JFa5XZryivuho8qf170/ZEO2teHFaQ2PJPU/Wo33FOJyDtQKwsmsjsbNcaEjaY41Ny3IjtPNnstOaqd74fx1gv21amc7lo7p+lWnl2qRlwKT4ZqlMOVKw53D4fzn3gl+Qw22D7xBKjj0FdDtFrjWiEiJFTytp7nqo9yfWtFNlpfMOlFsrChR8tFKviTJSM5pLqS5JhQHl5wEpP604WrArm+v7qFj2RCviO9Lkx0EI2JKnmA4Tusk1IhzegmFcsZA8hUja96TI21oZtOetFtuGlja+m9FNuetLNSGbbtTeNtS1L+O9ZMnHeoWw9ToqB0g0GZQx1rT2tPcioUhjGwlWanK8q9KWsy0qOEmpw8cjNUM4BysEVhsYVQ4fBABNSocHmKguSDkHFScwoQOYHWsl31qAEi3NjvQrq/Wtlrz3oR5dQJGrjm/WhHljO1bOKOaHWahTNHFUO4s1Ks1A4cgUSEzDmIIkxytv8AxAMlP5hSmXaIklZCmvDX5p2OasFtSUoBT1FETLUmdmQz7rw+JPZXr86cnhklHSpo0tJUOaM+25/Kv3T/AGqB+1z4vuvRnE+oGR+oq1QF+G4W1ZBHY1LcHwhOM/KmqxiZVIt2mbpImwG/b2g1K6KT5+vp8qbrbHWq8tJjOgjY9acxJnjIHNSxyJCgUG8C2vIoxwEDI6UE6vnznrUQQU2oPI3rzQLSsHpQkZwgncADrml971XaLc2Uvz2ivoUNnmV+gq0mLaQbfb23FjrS3urHWuS3J1yZPWtasmp9Ra+EsKat7BSnu451PyFIbA+5KdfLiipWxyamFxaGy1FpA8q805UslgqYJA3G9Atu4NLkaYMaNrzRbavWljToo1peRSmaohCnCKElzPCQo53FTLJoKU3zpIPeqQQnf1A4hRG9DL1C+TsMUY5aku9E71CbOU7ctExlcdPRb+82sK5qPe1K6sABQApWq0Z7VEu2qT1yKE1KscsalWlXvnNOod9beAwreqKqCsdFKFebaktqBQtQNWJsrOmtT0rHWiBIB3Brn8KdObWlK9x51eI1smewMS2ymQh1HOUt7qRvg5HX6iijXKW8V6MNt1dTSm830EF3NQOLrRLnUHb51nw3HlBLSFLUeyQSaFJ+hjlFLW+iFa6HUujXbZcEJKlQpISOpLZ2pY6vbrVuLj7QuNsJ/wCDT/RhxdRoJcUEjc1Gtzej7bGK2y8odThPyq0LmxlA91OKaxwOopXGThWKaMKCRTUZ2wa7QuUCYyndJ98D96USCZTyUpFWdC0rStKsFBSc/Kk9lhmQ6Xcbdqsr2XqTCRIbO3vDoaDjtqbHKeopnzbbdqj5Qs83eqLwibd6pUaX3JxUVJdAyO9F3FJjN+OncJ3VQftkedF5g4koIzzZ2q0U30c81JqVu4y1RIspZS0n7wIJCcn96qktQBIFbrEcXm6ORBiOp37v1HnQcpeVGtMImOc+wR49aksN1Rbrmlt8gNP+6VH8J7GoV9DSafnxgBUnEKEjroZ5k8pqvzGlRJCknIB3FC6O1YkFu3XJw74S08r+iT/emmsJsOMltlS8yc5AT2T61mlE2VzQM09mjmXsY3qux5QOCDTSO/mktGyMhylzNauAKOKEbdJ2olCuahC02SwBvXlII7ZqVB7VIE5qmNhLAH4TjkqZtlhwe+jBqZTW9e8Iq2AOaiWvEafvJLWQqt7BzgUMqEhJ2SKdtWtSmHHVuBBSnISR8Xp6UKlseVPv8a2nPuxzTFT9Qp8nl9mW50wJmIlKgSkbdKsNocMiP7AHA0+Fc8Vzm5eVR6pJ7A4/WlxQAM9KiK8H0oK7OEtFeVSrocfn4/Y6N4uDJUzIKFLQcEPNJUoH6iopN/uDg5fa1oT+VvCB/SvImMXhIalupYlgBKJCtku+jh8/X9aW3CNJt7nJJaU2exPwqHmD0Ip1krM5Rk2v/vZhpr8dy4WVpT/Xv+0TsXd6K+HlKW6oHOS4oK+hBqS9Fq4RFXBkJ52VpbeUMDnChlKiOx6g+tI3H/XamLry4enHnH0JQZvhtMJxgrQglRX+pAzUqnKUZRl6B8qqNdkLK+pal+18/wChYw2uXJaYbGVLUB8qt646IzKWkDZIxS/R1uKW13B5OCv3W8jt3NNJ6xzcopSWGiT7wGZGCTUpkBJwNzQi3PDQT3rIcbt8f2uUCpSv8NvuaMXg58BSLPIeOy3sNI+tFWiGI6APSkunZlxu5cclLHs3P900E4CceVWxhrw01aLSDVq8NfoaiWstq5h0NTSsFORSGTqm2NRnFofMvwypJRFHinmSMkbbZA3xntVqLforcGstwPxlJz1FcnvVzcskKXCcfUyHCQnzUM9BVqj8QrKqW1HdXJiokf4D0lkttPD+VR2/XFc54i3li/XqPHiJww0SPEP4yep+W1Gq2n2hc5rOgVnlbYUtPRe9ASFnJotxYQ0EJOwGKXuKBVWmKxGN+zU7ilcpIL5poSOU0seIU4djUkgkDqClKwmjkqdfPO6tTi8bqUck1rGbbVnPWiW2xk4FDxDUmaxpJbVy52p1Dl9N6X2rTN2v01TNrjLf5MKc5fwgkDJ+proA4J6kjNLU07DfUgkJHj8nMPMDB/qaROp/Bsqu6EjD4V3o1DmO9bwtA6sXKXGNqDTiB/nPJQF/6TuFfSorjbbrp95LV4t0iHzbJdI5mlH0WNqS6Z/g0q2IY25kUS2aWNOUY0560hmiIcEjGcZqaOtpLaVoHOtQzg/h+dDsFTighIKlHoAMk06asU5Udb7iEspSkqw4cE49K6f02+VLlOFfKXw/wcn6vCmxRhfbxj8r/l/QDGdcWzKU4rJC+QbbUMU8pqaHlUJatvfcJ/rWhl+zhQQAoqSUqyMjBru/VvBs8jjdbJRjGK7fyzhfR/Oh47nTTBylKT6Xwv2CuK2oZSq3WvINDOqArxx7LTy3yBUsXUM6A2WUOpcjnqw8kLbP0PT6UvccoGS+AkkUcZOL2LE21wsXGa1Dw6nba+8btFrS8Bs54ROPXlJxmooCZmrrvzS3nHEpwXVk/CnyA7fIUit0STeJyIkZOVK3UrshPcmun2m1RbLFDLCN/wAaz8Sz5mnc5yWSfRlVFVcuUV2GOKRGYShACUoTypA7CkkiSFqJJqW63IJPIk71XrvfIthje0TDzvLH3UcHdZ8z5JqJFNhF0vEaxxPbpeFqVn2djO7qvM+SR50BZpcvUbSZMhXM44TnHRI8h6Vzq73mXeJapctfMtWwA2SkeQHYVfuGdwhrjpjLeSl8E4Qo4z8qLiwFM6hZIIjxUIAAAHlTM+6nFYhpCGBnrioZT+FYzUwPRTxJnSGNOCPEcUy7PktQvESd0JWrCiPXAI+tRQIDcVtqDBY5UIAQhtsY2FTa45VwobSkJKPbWjkhZKSCSCOUHG/ntvTDTKVqu+cK5PCVk8uRnI79j++9NUuNWoZRWpzxie82Nl6MbfdIg8B8coQtOx/0nsR+tco1HpeVpt2O464X4/N4Tb56k7kBXrgde9fTkmGxNjLjyGw40sYIP7jyPrVMm6QY1DbrrYJih4oRyJc75O7bo+o39QaqjyFN8ZDfL8PFyicGecJSBQwTk5rbw5DKlxpSCiSwtTLqD2Wk4P7VKkBCcmtjWPDikD3uoPalau5oyXJC8pT8qEIwBQMI1BUghQPSjo0hK0nJwQN6E5cp6Udp60P3u9Q4DDLrpedSlfhpJ5UFQClHHQAHrVxWl6d+4WWNvSWjUXKW3ibcsPufmCD/AIaPTbc+pq62u4x7rE9pjqynmKFDulQOCKA1NDL8KHb4+UodeSzt+FsA5/oKAeiy9PzDKtjQeZWkJfhg8vOAMBSD0CgNvUVlstXLGdmnxZSr2PwWRxSE45inPbNLJ9xtzrDkWW0iS04OVbS0gpUPXNVcX5N7fddR4ra2VeGtl1PKtvuMj17Gtl5UrJ3q+OMUUDUFrasF2XGjuc0N0eJGC15WlPdJ77Hv5UO0/wBKsHEFxDVsiKUVgl/lTgjl+EncEZ7diKqtuuDsSS1JYVyutKCkHGcGk2wXJP8AI2qTxr8Fos1wuNuQ85FhuK5k7uFonlA75xTR64SUWAvPuqcfnL5Ug9k+greZcL8xY22XjNlT7gMqQ22SGGfLYfEaXydasMNNMw4fvsp5QpwY5fPArs08aapRlZizPX5/r5Z5nzaZ33wsppUny1vfx61v0t/6F6lPxGkMvNuNgjmSFJKSR9agW9npUE69Sbk6HJLpWUjCR2SPIUIqV13rleb5lnkT/lJtL18f6PQ+D4saK/8ABRk/ef8AoU47tQjr2B1qF2UPOlkqeE597FY0tNUpJBEmWE53oaJGlXmUI0VJKj1UeiR5mkcu6ZUQk5q78Otoj0hQ+JWM/KmRgZp2lz0/ZotjhhplILigPEdI3Wf7eleuVyx9217yztgUsu2p4VvaUl+W00r8oOVH6Cueag1xJloXHgBUVley15+8cHz7D0FOUDNKY/vuro1oWpuMpuXP7nq2yfX8xrnk6ZInyXJEp1brqzlS1Heo0nNZUnvTYwwTKZETTiy7IOPOlBGKb2k4bHrTFEXyLpC1neLUwltuetTY6IcHOP671u5xPu6l5LUVQHUcpGf61U5jmCCfKoEKBqcCKxn/2Q==","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-admin-02","name":"Cao Nguyên Mỹ Duyên","email":"myduyendkschool@gmail.com","passwordHash":"636c771204333dbb06981cc297670cb80615fc59500ecc1ec47bdcfa59bbe926","role":"admin","position":"Quản trị viên","grade":"12","combo":"A01","subject":"Toàn hệ thống","dob":"2009-09-03","gender":"Nữ","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","facebook":"https://www.facebook.com/share/151ntCNR9nP/","bio":"aim HCMUE","avatar":"data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBAUEBAYFBQUGBgYHCQ4JCQgICRINDQoOFRIWFhUSFBQXGiEcFxgfGRQUHScdHyIjJSUlFhwpLCgkKyEkJST/2wBDAQYGBgkICREJCREkGBQYJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCT/wAARCAEAAQADASIAAhEBAxEB/8QAHAAAAQUBAQEAAAAAAAAAAAAAAwIEBQYHCAEA/8QAOxAAAgEDAwIFAgMFCAIDAQAAAQIDAAQRBQYhEjEHIkFRYRNxFDKBCCNCUpEVFiRicqGx0TPhNEPBgv/EABoBAAMBAQEBAAAAAAAAAAAAAAABAgMEBQb/xAAlEQACAgICAgEFAQEAAAAAAAAAAQIRAyESMQRBBRMUIjJRYXH/2gAMAwEAAhEDEQA/ANPRaMo5oSCjoM0zIIgoyChoKMgpiCKOaKgpCijItAC1FFVaSooqjimI9AoiivAKIq0AfAUtRXqilhaQzwClAV6BSgKYhIFe4pXTX3TQAnFeYpfTX3TQAMjNJK0QivCKABEUgijFaQwoAA680MinBFCZeaAANyKCy804ZaEwoAA4oLCnLigsOaAGziguKcstAcUihuw5oLinDjFAcUgQpRzR0oQFGQdqBBUFGQcUhBRkHFMAijFGQdqGooyDkUxC1WiqKSooqCgBQWiKK8UZpYGDQApRSgKE9xFCPO3PsKbnWbVD5nA+9AD9RSwKBa3cNz/43VvtTgjAzQB8BXvTSPxEQ4Lr/WlhlblWBHxQB5g+1fEYomK+xQAEjNJZaN00lloACRSWFEIpJFAAmFCYUZhzSGFADdhQmWjstDYUAAYUBxg05cUBxQA3agOvenLCguKQxs4oLrThxQXHNAHqd6OgoUY55o6CgYVB2oyihpjAoyimIKtGShoM0ZBigQtBRk4FDQUt5FiQuxAA70AL6gvJwB81H3urpGCqNjHdqi9V1+MgjPTCD396omt7nLFlVykWccHk0LZoolq1Lcqwg/Tcu3uTxVdudSu7sh2mPT6BeBUDBO97Oevqx6AVLgJbxdTedwMKg9DWqSSLjgyS3FCf72X2jSqLbrkctjnsavEG6bi4hVp43VSgOc9jjtWZS6fKbn8XPIWl46R6D9Ks8l0RbS24YK7AFCfgUtMWfFLHSkh/eayZSZI2JGfRqJY61dwkOk7nnsTmqpDM8V51FiYnHmT2PuKmFVogGXzIeftVOKMrLlp+9FVxFeAdH849PvVpt7mG6iEsMiujdiDWN3k6tnBwRyRT3b+559JuAULNE3DITwf/AHWco0FWa3XhFNNK1S31a1E8DD/MueVPzTzGakATLSGFHYUNhQICRQ2FGOc0NhQAFhQXFHYUJxQABxQWFOGFBcUAN3GKA4PNOJO9CbtSGhq/rQJO9OZAOabyCkAtKOgoKUdKYMKgo6ChIKMlMQZRzRV70hBmioKAFghRknAFVXcWuAu6K2IU7nP5qf7j1dLG2+mGw78celZxqd29zn6j9KjsPeo5bOzxvFnl3Ea65rwdWbr6FU+UZqCs5heE3UxEgY4jUegpd7aw3bmKbJVeeKY6V1W1/JAWyAfIMcAVVnpYvDeGSlk6LXptvHB5gT1Nz8CnoOW5Hrk/NNLJVkiEg+1P4IzKcAZos9d4EsfLoDJE0jNIwx7CvJ2uJZ4pVACo+D8jFPJIWjPS/HFDB4xTUqMMvxa8mMZchMsYWMtkZXk49a9s71pLdeonHIApnqQkRBKhPbDD3FIti8tuv0xj3q3O0eb4nx8Y+RLHPdBrmJmuA6Hj1+aQoaOTDDyn1rxTIsnQynt3oN/cmJVABznmpjJt0dHl/H4ceNzWmWTbmtz6PfK4J6G7j0YVrFhdx31sk8eOlxkViFnKLqFMNyDkVoGy9XMRFlI3lI8uT2PtTaPn5IujChsKLnNJIqTMCRk0NhRm96GRzQAAjNCcZo7ChMKAG7DmguOacOMUF1oAbOKC4pw9BcUANn9aC1OZBxTdqRVny05T0oCCjxj3oEGQdqOtBSjoKYgydhXlzcx2kDyyHAUZr0cd6qG7dZVgYEfCqefk0m6LjG2V3cGtvcXDSMfXyr7VVZtWjnJRXH1B3Fea1eBEkkc5B4BqkT38kMxMTD6p/iHoKzR6njZ/ov8AwtE16sKNIz4C+/qaZR3fSzahJke//VQ8NxLqDKZz+6j7/Jq52G3rHVtOtpneQqRkhW4J+apaOyUsnmS4Y/Q30PVLqWUSliI5ThYz6VpGkWBHS7HzEZI9qqu39vpDqB6G64kPlyO1aHZ2+IgMY+aTZyZMuSCeJvQ3v9PS4gOMB17H3qGSwl5LqQgPrVmS2+krZbOfWvJ7cPCy+mM0Wa4/Pngi8cHa/pXLqzR4sY57UyjgEKCMD8tTxhzGRUZexMq9QHrVeivj/J+nm5T9jQge2Peo7VTHlIwAWb0HrS9U1NbCPOCZD+UYpjpJMzSXs3Lu3HqFFNOtnseVOHkL7eL2x1pbtDLgdh3B9KtUDtD9O4jOCCGFQcaRSMJFC9Q7mpO2cgBM5A7Cq52eLm+IlFNqXRqej3y6hp8U4PmIww9jTw9qqWx7yQST2b/k/On/AO1biKR4b7BMKGworihmgQF6Ewozc0JhQABxQXFOHoD0AN2oDjvTh6A4oGAcd6bOMHinT+tN3pAepTiOgoMUePvTEFQUde1BSjghRk4xj1oGNdYvxY2jNnztwPisy1q8LElsYPJzVn3Jf/Wndc5VBj9azTc180paBCFHdifasZOzqwxK5rF1Pqt6ltAOoEhRzgE0m82Vf2dhLeTTxBlP/jHt96hbu/liuY3t3KtG2VYVL6hu+61PTDbTKqMPzOD+YULo7sX0OMvqd+iHlnW3CQIfl6tuxhfzsY43ZLdj2I/4qhQBru5OFYoO5HrWk7T1+2slijlH0gnGT2qkjDHklB3F0afommLbRJ79yT61YIh5cVA6XrtjdKhS4jOfY1Po6uoZSCD7UqMpW9s9aNiBxS2TKn0rwuOOaUzgigkjzEPqHHAPamdzagq2e3epG4PS4PtTe4IdBj1p2XF7srW4TaDTpBJGrOFwvHY1TNL1BrQtbSEdBPlJ9DV41y3ja1dj6ehrOb8iK4bkYzxirjvR2/dz5qa9Fmtbz6U46iCrcZHpU5ZzKZgB6jPFZyNVkSL8Pn835T7VPbe1cosKu5YjjJq4w9l+X8nyjxh7Na2YivedZIDL2z61diKzTQ778PPHIjcEelaNaT/ibZJf5hmkzw5IU1CYc0ZqG1IkARgUJxR2FBcUAAcUF1OacOKC9ADZxQH9acOO5oD0AAYd6byU5cd6bSUihSnnFHQUGPkijp3oEGQcUK/uVt7V2J9OwoyVC7lvY7azfrfpJGB80NjitlJ13UTbxPlhliSayvcGrGaV4uo4J8xHt7VObu1tpHdS5CjhQKZ7b2fZ7itPxd1rtvZztJ0LbyAZPzyaxWzt/VFSaL/DyXkvUsSccAkn4HzVdvdUv5MlYpbeEHsyH/ckVtVlqceyt3R6KXtZLRUA63XJ+oexB+a2CF9Kv7dYJLe2n+phpMKCP6V0QxprRy5Mjg/yRxpDqt1BGGSdw2OcGn8Gr6gqA/iGHrg11nc+HuzNwX/Vc6FYssakFvpAZP6VDal4D7F1O9S2tLWW2IBaQwysAB7d6r6dEryV/DANM3ZqtmyyqqSgds8Vo2zvFdDPb2eqs1s9welHZvIT7Zqyav8As02Cxomla1cRu7dKrMocY/2rAvFHR5ds7pl0J7qO4Nkijrj4GSM/1qZRSVmsM3N0dZW14JyrdQYEZBFPRIMACsb8C97S7hshot4xN1aL5ZW7SJ6c+4rZo7JiAA6E/esTaSRG6xcGKEt3xWe654mQaSXtZJgs6jPQo6mA+cdqkPGjdsuzNvYhdBe3R+nDznHuf0rn7YtpqW6t1Lp8JNzd3wbJkbBYgZySaqPYcuKLnrHiXJes/wD8hlY+/SKgrjeLP0kwMQP81aJZ/s5bqv4nWeaxt8Eq2SWI/pTvT/2XNQulkgu9wQRPGcERwZyPfk1rwowfkxZmA3nZGPpuIJ0P8yEGpnbm6rS9lZEmwR+UMMH+laDbfsracqSi83Dds8Z7RxquR+uaDrP7Pe2NtwPqEevalAYh1q7FWGB3z5atKSIeWEmTOiavmONs9RUVsu25zcaRC5rnHbN4QDB1vJARmKYoR1r71vuwLtbvb0JBB6eM+9ZSdsrItWWJqE9GahNQYgWFCejsOKC4oAC9BajuKbyEKCScAd6AAuKbycVH3+7dJspDHJcgsOD084r2313T75Q8NwhFFDSHErBVJYgD3NU/cW8Y7BzDaIJZB3Ynyih7t3Sn4n8Bbyj/ADdJ5NZ3rEzyXBxnpq4xsaRuUdHTuKBHyM0ZXC9zWdioMWCIWPYAmsy3puB7gypBFI0cf8SoTk1piyIwxwRS1it+xijP/wDIqXs0h+Ls5S1SYRk3F6WVycJG6kf1zVY1HVpLp1VCVUEcg8967K1Hb2k6vA0N5YW8yNwQ6A1ju+v2fbWTqvNuSG3Yctascof9OeRU9GvOynXO2r7XLVL60zK6qrcnzcD3qEXU9y2V9Jc2erXUDN5pACMAjjHSeKu+1dYm2+q6RrMDQPbN0fUIwCPc1VNbnsbDULlnvI7nLsAqLzg85zWiaW0zRRc9SRZtF8XNR0/aF/cahehtSjykClOkknsT71nml+LG+dEuXv7fXp5WmbqdJlEik/Yjj9KZ61qbapZ/h2k6FhOY16fM33NRhMn0FCxqEQeZvmm8zZj9qk2dN7R8WtY/uPPuzc8UC9ELNAsCkBvQHknk1y5rer3O4NZvNVvG6p7uVpW+Mnt+g4p3LuDW5tIOjtqNw2nEgi2LZQYORj/qmEWnyyW81wvSEhx1Zbk59hSlNPQQwuLLZ4c7n17StYig0Kyiu52QqImHf5JrZp99eIem6c93dbStumJcuVnzge+OTVI8BdJb+8bXv0iscVsRkjuWP/qugL62/EWE0LKcSRlf6is7NGn7OXPEzft7u6a1mubaOOD6ZVYxkhW9wfWqntncFztfcFhrNqcS2cqyD5HqP1Ga0Xd20ki8P7a7kVg9jdSxyYHOCxAP/FZfPp9xbwwTyR9Mc6loySORQmDjqjr/AHV42rtva9nuSx099QhvY0LKjhQrEdyTWV2/7UO4r3cNvdHSbO3sGYJKgdmYr757ZH2rMDvbXJ9txbakniOmx4wn0x1kA5ALe1RsgRrXoWPocEY44PPetnlXo54+LfZ0tvPxvbRrmFLCx/GyTwfWB+oAhHtn3rP9U8UNwbw0p7OS3Fss8gCiHLeT1GTzVU0y8sXS2gkRVuIowpmZ+ok/Ge1aJsyxhsIru/v4YY0XpVJGYHNN5OfRpj8dY9tWx7pG8NW29o9hpsVnbLGyFRLImWPuK2zw0SMbagZeC2SV+c1z1uPVFvZbaC18sUBZlOOSSa3Lwgnkn0BOt8FeGQ9wazSplZei+tQ2orChNVHKCbtQnordqC9AAm71UN+6w1hZrDG3SZOSQfSre3eqlue0gu73pmUN0rwKTdFQVujPbCzk126+nGDg8s3tVo1C0h2zojtEnVLjAJ9zTnSrWz0ZneRoogx9eKru5twrqcd41uwlht/IF9C3zRdmrSRWNNsbrVtQYxK0kxJb2zXlzoGsS6gkBsZFT6gV5McAVZPDcTzXUssqKuI+Md6vN0B04xTlOtISMn8NNZ3jvWYX+oXa22lxAACKIKZ2+59K1pXwAM5xxzUdYWttp1rHa2sSwwxjpVFGABTtc5rNsTHcbkU5Rz700WjqeKViHaNmvXXqXFCjcA5pZlBpjM58UdpHUrRL+2izLBnqCjllrIhs4Xsjmbqjx6CunLhUkQqwBBGMGqDuHb34Gb8REmYZGxx/CT/+Vm1uzrwZNcWYVqm19ItzJHFqLC6UqAsnYEnnNDvtmNDkW8xuIWUHrHYt7D3qf1zRJJNXuC0eCW7EVd9L0Rzty2tehQVTI49aaZu41sxB9uyw5BU5pztzaF7uHXYLC3h6lLZkJHCqO+a1ux8MrjVJMydUaEkl2FX3a+2dN2yPwtlEr3GMvMR5s0PRm2vQ42dtO10KP6MMaq5ADFR6Crm9qHg6AMYHFMLFVik57n1qYUgp3powyN2UbXNo2+raNqWl/TUC5Unpx/H71ylqe3bzS9Un064iZZYHK9BJwPt8V21PAPq/VU8+wqk718ONP3UfxcCJHfr/ABgfm+DQyoS/py5Htu6mOQuM/Hapddl3jabNdSXEaLAQOhuCwPrWmjw+vdLuwJY5Mjv6jFD3zoZeytAsQAiJBCjv96X/AE6KT6KLZ+HyyoXg1SCf/Kg7VP7d29cm+hsbguIFbqIJyoUc5qY2JoskUcxW2kYZ7gVqVntK2ttPjuXQG4cebP8ADn0pNXsJTUFTMc1yBxrUaAKizsOgD+Eelbd4Tu0cc0IHlBwD7nFZVuq3XUNyyCwAC27BUK85IrbvD3TJNO0oxzqBKX+oTjvkZrSH+nHmekW5u+KG1LYgck0GSVAe/wDStDlEN2oUn5aKTkdqE/bigALkAc1nu+9attNuGumkwYlx+prQZF6gawnxVmf8XOgPlWUUJWXDsq+ubpvdTukjjdhJMwVAe+SePtVhmSLQLOLSiA82BJcOBy7H3qtaNPaie2mkRJHSUNwPQVIbm1FVnlnI80jZ689vir9mvZcdg3sks926xYVQFDelXMy/V4/l71UPDJll2usvThmlcn+tW+CM9Dn3Nc7fKQS0NoySBmnKHimayxIPNIopzC6yDKsGHwafFmdjxSKMpGKbRnFGUnFIYYMADSTLQ2PGaZ3V0Ilz1Y+KTY0rHc0oUA5oF7At7ZSQuMhh/vTKC4a5fzNhRyaf/VHTjNItJpkBp9jBIgWaCN2XIJZcnNTVvZWyKOmBB9hUPBP9PULiLHZs06v9wWOjWrXN7cJDGozljRE3lbJlkVUIUAfAqqalcXOkXstx0tJE/fo7g1UNb8ftLtGaPT4mnI46z2rP9Z8bNb1CU/R+lEpPtnihxbFCai9mz6Tu1rqQfVR4snjPardaa4kyhfqDI9M1y9B4u63b5IFuw+V7U7h8adZjnE8UMCMFwQRwT70KDQ55IS6OlTrc34sR/Ryh/izz/SnUYcu0uCvXzXNieP8AuGCVXFvaMB3BHervoX7Rum3QVNUs2gcjB6eRToy5I2YhZFw4DfcZprNo1hOeuS2jY+xFMNv7u0jcsKy6ddxy9Qz0g4I/Spvq4+KAuhiLO3t1KQwpGP8AKuKZ7wuZ7DRlhsldry4xFBGOcseM/YVJyt0lmAzjnHvRNtaBdXmp/wB4NVbzdJWCDHES+/3qkjOciq6Z4dXOmaLbxTOv4qWVWkcjJ9zWlWVgbZFDS9XlAOB7Um+f619HEp4jGSPk07aZIwAMnirSoxcm+zx19McCkEADAAoUVxI87JJgL6UVuKYgUsipjP2oJcn+Hg+tIujmQfBpZ7UACmPTG5Hoprnfftw0s08jt1IWOc10LdZ+hJj+U/8AFc07vuUjllEjZjMjKy+3NUnRpBWVG0vmstRjdFxGeDVu1Db11cabFfPIJYmA4XvzVHt5fr3ZtiMxA56h3ArWdost7oQt1mEiq3mQjlcVEpG6RYfDW3NroTwuuOlyQPirbb/lcezVDaPCtmGSPhX5xUxasCre+axj+xGQ+W0twuHjU/ekPYKAZIMRsOeOx+KKsfXKCScKO3uaOzrGh6sD71uYDdOrpBKkZoy9qYTXMoVEEnIbqY+y04iuUnQNGwZfcVnIpMLLIFWq3r9yNPDXN1MqwgdXftTrX9ah0m0M8xGAexPeufPETfk+vXbW0chW3Q8gH8xqGdGNezZrHWxqnT+FdRbHzBgeWqwQXi9Peuc/DjccttO9iHJ/iRSeCPUVuGk3E08Id2UD0wai6dHQ4Jx5IHfX62u4QhP/AJYwQPtVB8Tdv6zuCYyWVwxgAGIvQVaN1P8Ah9Ssr3npUmM4+af6bcxzZLDv6GhS2U4XE54uNk65bqWe2OB896+s9j63dgGO3Xze7V0de2UF1GV6QOKq91t+7tpvq2Tng56R2pvI10Xh8bFJ/kZA/h3uWM9I09n/ANDZpD7F3CpVU0y4Jx5vLwK26xutQhPRPG2R3IFSsV3MrBWR+fihTbOp/H4l0znmTY+4o1LNpk5A9hk02O1NdHH9l3QP+ium47e6u/KITg1N2G241jzPGGY98iqUjkzeNih7ObNiWe7NM1qF9Nt5onzgljgY+a6u0ueaTT4GuRiUoC4+fWo220e1s5eqOFFOe+OamrOFriRYY+5qjk6JPSbQ3En1ejKL7jgmpeWW9UN0QoBjynNOLO3W0gEI9O/yaI2DWiRyydsiLawuLYPPIPrTyHqai/Ukbh4WQ/NSJ7Uhu1AlojJgHU4ODS7a464wDyV4z70aaASAkHBxTCKOW3kZXXvyCO1A+zy7dVlwSM5o5ORUJezl9TAxwMVIxyZfFCCSCyAMrD3FcreJ9hNp+5dRtCrBPqfUT5U11Qxqrbk2Jo+572G6v4et4vY46h7H4pjhKjnDa+xtW17TL7ULVelIEJU+rkegrWvD/Q7eDbsc0Cn60iZuEJyyv61pFrplpplsLW0t44oVHSFUYFUTUZZtna8Z1X/AXB5AHANJqyubsfwOBGD7cU9t5+kHFem1ivLVLm3YfvB1DHY5pgJHgkaORSD3rDi0y7tFbsd668gxcWUcmBjK8E040nc88s00+pW0rOB+7UNwB9qlEtYc4+mKOllARnoH9KpSfscuL9DVtQ/GQI2CvWvU65zj4o1jOyZdmIQDAA7UifTvpBpLbyk9196itV1e3t9OlmLmOOMfvAeCCKuLTM+P8M38W923MusnT1JSGCMEYPDMR3/Ssnnl6mznPzUpuncDa/q012MiP8qD4FQgOalLZo5aoeaTczW1/C8B6ZSwVT9zW+6DqdwswtC6sFA6jj1PtWC6IinUY5JASkfm/X0rU9PuJNPubS56smQBmUfPassjpnb4sW4Mvm7bT8Vo8pRsMg6h9xVc2lr8eoRKxkXqBIZfUEVadTl+roUsjAqPp5OawjRNQuNJv/xMeRHKTx/MM/8ANS1e0NOtM6ChYSgACnkNuO2M1VNs7givYIwzYJHNW+zkVsHqGD8047FJNBo9KWbkrj9Ke2+iAEcZx705tSMD2qSiZQPSrRlLJL+greyEI5FOhGB2r0OCMV8zqB3ApmEpPsDJF5gAuSx4qW0i2Fu3U4w5H9KiJpGjhS7ViPpzICB7E1NRv/iM+hrWEPZjOd6RLl+xzS1lGOaadXlrxZsVoZjsyD3pJYH1poZ8swz2pP1+e9KgHZNCcZ7814kgIzmvmOTSAhNS01xcLcw4Iz5loiZYjFSTdqAVVc4HegbYMghaE3ejSdhQG70CAueTUFuXS4tZsJLaYYJHlYdwanGpjcd+TQNGa7K3Bc6Vqs+1NTYmWHLQSH/7I/8AsVaNTYF42z6EVXPE/RXNnFrVgvRf2Th0cdyPUH4NF0TcMG5NDtb2Ij6hGJVzyjDuKmXRpEnETB9aKowKQDXpasihTnAxWDeL+7IXvrrSbCRuosBcFe3H8Ofc1q29dxx7b0C6v3bzqnTGufzMeAK5burmS7uZbidy8srl3Y+pJyaIooF718Cc4xXhpSeVlb1BzVklo0nSxbWglmOJH5xirxaxNctAV8x4wPXFVTR7qPWbiKCMFjGuXzV40f8ADw30UMuFJ4Tnua5JXZ7eNRUPxLDvS9Njsi7lVuhhDgE+54rLdpWqapp4tJjg46o3/lNWfxh1tbfQbTSkfL3LdTDPZVqB8OkN3AqIOUaurFG9M8zLOpD6wN1o920EoKSoc4/hYe4rQtA3RHKsccxCMB6+9NLjQk1e1EE3kkUZjlA5U1VpBc6Pefg75CGU8MR5WHwayy43B36OnFOORU+zYrXVVKgo69J+akY9SXpHm/3rJrbV+iEYYjHbBpxplzqu69SGl6dM0YUZlmJ4Rff7/FKM7dIU8NK2zW7e/Mz9EOXb2FSUFuQC85BPcL7U00LR4ND0+K1iZpGUeeVzlnPuTUg78HPauyGP+nmZMnpEdq90LbQ7yRzjEikcevUKnY2BZGHsKoPiRqK2e07vD9LF48Y/1irlpTGWytpOrOUU/wC1XRiTSNyRmksSDxQIZuueQZ7Y4orHmpKGrSkXRBPcUNLnJIz60m6bplLetRQuT9YgHtmnQFhS4+aOJurtUHBck+tPopuM0mgHjvk9IobHFISUYye9fFs8+lJoBDkk0NqI7dIpsSS+T2pAJems6grginEhyDTeQfOaLGiKvIVmR4JVDxuMEHmsftbC62pvuXToyRp991SquOAwrZrpQQenNVfcumrdxRXQTFxat1q3x6ik+jTH+1D7rJrwuAMmhdVRuvaoml6dPck8opx96xLSMj8ZtzLqWorpED9UVr5nweC59P0rLiOaltSE1wzX0rF3uJGdyffNRj+9UkOQmvD2r2vSMrVEkltzXDoF6bjo+ojDpZR3p9uPdZ1i4gazEtsIT1BurBJ/Sq6AQaWgzU8VdmqzSUeKegt5e3N/KJLu4lncDAaRskCtN8GovrG5AxkEcVlyqe/etT8Cv3up30B/kDYrTHqRjJ6Nbjs8EADzUS40i11WI295bLKnbJ7j7GpMWnQVfnjvTiFVZ/vWzSZCm10Z7qHhlqT3BGnTQNa/w/UYhgKv2yNpwbW0wQrh7mTzSyY/Mf8AqpeKJQvHFOY/Lis44oxdo0yeROaph1pE7dMZpS968nH7omtDn9mR+MeoNDo30S3Es6jHwOa1XZ9wLvbemzjjrt0P+1YZ493TQ/grUN+aRn7+wrZPDOQtsPRHY5JtUyaTKfRM2cx/ti7TJ4x/xUqTUDb9X9tXLqccCpRbkqMMM49aT2IBfkAsc4qAMmHkI/mqa1CUMrEe1Vf8UBO8ZPrmmOKJW3nqUSUhADUDayfvORkDmpKCb6rhOakGSiSEgUQP802TpUZY4FFDAjg5zSaEek9bcUlq8d+ngd6HI5xSAQ5HbNNZGLNgA496OwxQmOKQ0NZWLDoQc+pqO1CzaW2myckoeKlH4oEwDqUPY0FJ7KyXxzVa3tFJd6Jc/TySqE4HrxU7I56cDuaj9SVxbyBh5Chyf0rOMTTlRz5qR+jbi2Ix0+bnvzUK3JqU1RmldpeSgPTn9Tio4AGmU9iCMGlKAQftmvCOfelDk8famI8CdQ7CiLECMY+TRI4eoAZwDSJCFPTn70kFCQR1AAcVongjdGDeX0v4ZoGB/Q1ncfLDHarNsLUv7J3bptznC/VCMc44biqj2J9HVTIChpj1lZhzjBp7HIHjOOfmo+7yG49K3TMkT1u4dVb4o4Izmo7TpeqJRmnvVgZpCY6Q9qI46kx3pis470Y30cceXYKByeaSFRzh+0Fcq28IbUH/AMMAJHyT/wBVvPhqCmwtDU9xaJ/xXMni1rcWueIWpXNu3XEhWFfnpGD/AL109sqJ7XaOkwsMMlqgP9KFtjl0Sdpzqk5+1PJD5qaWnlu5W96PK+DQJjS/fCke4qsS6dLMzTo4GDwMdxU/qLklVHr61XdS3MlirwQjqkXgZ96uEbE5OPQ6ExiiaMHzD83vTuzndI+snzHt8Cs+0W4mj3LNe3l0zR3SYYMeAR2wKuSXS9OVIYemDUyVFxdolVnkuJOjqPJqSEojAVT2GKhtMYkNOf8ASKfCTJzUiY/SQnkmvurLE5oIkwuPWlK2aTELPahNjFetJnt2obsFGaTGCc96DIcGiMcjNBepGU1SWfOPy1G7numtdJuJQeFjY49+Kl4VVYh/MRmq/rER1m8g01DhOsPMR/KOen9aqKpFN2zB9ReaCL8NNEY2IUkMMEHvUbn2q4+K7Wy7qkitxgogD/eqXmszT0KFKB4oeeaIp7UAH68KBQWBZsmviwJAzivXxihAz5T08DilxzPE4kU4ZSGB9iDmhKea86jnnmmI662lqX9q7dsb3I/fQq3H2p5dJnJNUPwQ1tb/AGelqzgyWbtER6gdx/sav0uX7VsmZjnTOI6euePmmlkAiAU6Y5ofYmC6j6VDbtvTp+3726JwIo2YkH4qcVKpXjFO1rsPUipx1IF4+TinYR7Oa9LjbWdftkk5a6uVDH/U1drWES21lBCBwiKv+1ci+Fth/aG/NJhxkLKZD+gP/quvxwg+1SgnsTGcSMa+lfJPekK2CaRI/NMki9fvVsLOa6ftFGz/ANBWMf3kaQr1E9UjElic9+a0TxXuvobRuwGKs5VBj1yRWMiWC1twxOTjJqlaQUWO8122tUyWMkrcBAOWPwKt+ydI3G8LX13ALewdMrFIf3n3x6U18Ldhm9ZN0aqit9Qf4WA9lX0Y/NaZq2pLp9qZLmRY4l4wPX4FQ22C0RFvedMiQg4Re1PPxIEgXNVn+2nvtQSOC3Co74DEcn9KkZZHhuOlx5lODR0VVli+pnuaIH8uc1GrcZC/NHWfq4FBI8Vhg0J3yaG0oUYz3pPX6ipGhbHigOxpTOaETSGf/9k=","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-student-01","name":"Trương Thị Huyền Trân","email":"huyentrandkschool@gmail.com","passwordHash":"0b0a98bb181ac5c2215e11df34d955a525b8d137c548766ea74bc8b624dff9f4","role":"student","position":"Học sinh","grade":"12","combo":"A00","dob":"2009-05-14","gender":"Nữ","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-student-02","name":"Cô Quân Tường","email":"quantuongdkschool@gmail.com","passwordHash":"377f31191aeb4a3989b3c8978b4239678a2e5bf33cb7138b8ac0e02bbc3dc354","role":"student","position":"Học sinh","grade":"12","combo":"A00","dob":"2009-07-16","gender":"Nam","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-student-03","name":"Lâm Kim Ngọc","email":"kimngocdkschool@gmail.com","passwordHash":"58ea5366b3e1f970070c9bb7e9cdb3dc2aa23f8188e3433d4dbee7ed914827c2","role":"student","position":"Học sinh","grade":"12","combo":"A00","dob":"2009-08-19","gender":"Nữ","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-student-04","name":"Trầm Thị Hồng Ngọc","email":"tramngocdkschool@gmail.com","passwordHash":"ef6f340ae9e0c487b32e653eca5e710666855418d2f83b85100b68acc213ec58","role":"student","position":"Học sinh","grade":"12","combo":"A00","dob":"2009-04-14","gender":"Nữ","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-student-05","name":"Nguyễn Trọng Nguyễn","email":"trongnguyendkschool@gmail.com","passwordHash":"27f1612e9d6e0097222f0cf2a37739a40ad89ee2511997f04f32b76f7270bfcb","role":"student","position":"Học sinh","grade":"12","combo":"A00","dob":"2009-08-14","gender":"Nam","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-student-06","name":"Nguyễn Việt Tân","email":"viettandkschool@gmail.com","passwordHash":"d44850f67421993b9710f9591f2db6c7ffe76ba3ed9da7ae69315bcbcf854390","role":"student","position":"Học sinh","grade":"12","combo":"A00","dob":"2009-11-07","gender":"Nam","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-student-07","name":"Nguyễn Tường Vy","email":"tuongvydkschool@gmail.com","passwordHash":"118579ad12ece3cd17bbde4b50a633f39bc437feba3c1367644cc565d8b66b93","role":"student","position":"Học sinh","grade":"12","combo":"A00","dob":"2008-10-21","gender":"Nam","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-student-08","name":"Lý Ngọc Mới","email":"ngocmoidkschool@gmail.com","passwordHash":"eb423374b8d908767b8160f642971c4b72bbb109bdd1464e2b62318f12de5e2f","role":"student","position":"Học sinh","grade":"12","combo":"A00","dob":"2009-01-22","gender":"Nữ","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-teacher-01","name":"Trần Văn Phúc","email":"vanphucdkschool@gmail.com","passwordHash":"5e3e27611ce75fd467c972f66180ec8f2b32234284d710e179ea20907652eca2","role":"teacher","position":"Giáo viên","gender":"Nam","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-teacher-02","name":"Kiên Nhiên","email":"kiennhiendkschool@gmail.com","passwordHash":"d98b694a3ddc6bbc98e6ccb1727bbb2db7e56e4bc2ced315f0bfdff6cd9f3aef","role":"teacher","position":"Giáo viên","gender":"Nam","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","active":true,"createdAt":"Khởi tạo hệ thống"},{"id":"acc-teacher-03","name":"Dương Hoài Phúc","email":"hoaiphucdkschool@gmail.com","passwordHash":"b769c79859a68a64a2e0d896f66ba38f8763a52c1a587f7a6aa3764888c1a8c6","role":"teacher","position":"Giáo viên","dob":"2010-01-26","gender":"Nam","province":"Tỉnh Vĩnh Long","school":"Trường THCS và THPT Đại An","active":true,"createdAt":"Khởi tạo hệ thống"}];

      // 1 Sample Exam (Toán 12 THPT — đầy đủ 3 phần: Trắc nghiệm, Đúng/Sai, Trả lời ngắn)
      const DEFAULT_EXAMS = [{"id":"toan12-ck1-dvd-de-01","title":"Đề số 01 – Kiểm tra Cuối học kì 1 Toán 12 (Thầy Đỗ Văn Đức)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Thầy Đỗ Văn Đức · Tenschool","code":"TOAN12-DVD-01","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Đấu trường HK1 – Thầy Đỗ Văn Đức (Tenschool)"},{"id":"toan12-ck1-dvd-de-02","title":"Đề số 02 – Kiểm tra Cuối học kì 1 Toán 12 (Thầy Đỗ Văn Đức)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Thầy Đỗ Văn Đức · Tenschool","code":"TOAN12-DVD-02","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Đấu trường HK1 – Thầy Đỗ Văn Đức (Tenschool)"},{"id":"toan12-ck1-dvd-de-03","title":"Đề số 03 – Kiểm tra Cuối học kì 1 Toán 12 (Thầy Đỗ Văn Đức)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Thầy Đỗ Văn Đức · Tenschool","code":"TOAN12-DVD-03","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Đấu trường HK1 – Thầy Đỗ Văn Đức (Tenschool)"},{"id":"toan12-ck1-dvd-de-04","title":"Đề số 04 – Kiểm tra Cuối học kì 1 Toán 12 (Thầy Đỗ Văn Đức)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Thầy Đỗ Văn Đức · Tenschool","code":"TOAN12-DVD-04","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Đấu trường HK1 – Thầy Đỗ Văn Đức (Tenschool)"},{"id":"toan12-ck1-dvd-de-05","title":"Đề số 05 – Kiểm tra Cuối học kì 1 Toán 12 (Thầy Đỗ Văn Đức)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Thầy Đỗ Văn Đức · Tenschool","code":"TOAN12-DVD-05","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Đấu trường HK1 – Thầy Đỗ Văn Đức (Tenschool)"},{"id":"toan12-ck1-de-on-01","title":"Đề ôn tập Cuối học kì 1 — Toán 12 (Đề 01)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Tổ Toán – Trường THCS và THPT Đại An","code":"TOAN12-CK1-01","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Đề ôn tập Cuối HK1 – Trường THCS & THPT Đại An"},{"id":"toan12-ck1-de-on-02","title":"Đề ôn tập Cuối học kì 1 — Toán 12 (Đề 02)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Tổ Toán – Trường THCS và THPT Đại An","code":"TOAN12-CK1-02","questionCount":20,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":4}],"_lazy":true,"questions":[],"series":"Đề ôn tập Cuối HK1 – Trường THCS & THPT Đại An"},{"id":"toan12-ck1-de-on-03","title":"Đề ôn tập Cuối học kì 1 — Toán 12 (Đề 03)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Tổ Toán – Ôn tập Cuối HK1","code":"TOAN12-CK1-03","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Đề ôn tập Cuối HK1 – Trường THCS & THPT Đại An"},{"id":"toan12-ck1-t0362-de-01","title":"Đề số 01 – Cuối học kì 1 Toán 12 (Sở GD&ĐT Hưng Yên)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Sở GD&ĐT Hưng Yên · Mã đề 0119","code":"TOAN12-CK1-HY-01","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-02","title":"Đề số 02 – Cuối học kì 1 Toán 12 (Sở GD&ĐT Cần Thơ)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Sở GD&ĐT Cần Thơ · Mã đề 2101","code":"TOAN12-CK1-CT-02","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-03","title":"Đề số 03 – Cuối học kì 1 Toán 12 (Sở GD&ĐT Bắc Ninh)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Sở GD&ĐT Bắc Ninh · Mã đề 0101","code":"TOAN12-CK1-BN-03","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-04","title":"Đề số 04 – Cuối học kì 1 Toán 12 (THPT Chuyên Đại học Vinh)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Chuyên ĐH Vinh · Mã đề 485","code":"TOAN12-CK1-CDHV-04","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-05","title":"Đề số 05 – Cuối học kì 1 Toán 12 (THPT Chuyên Hà Nội – Amsterdam)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Chuyên HN – Amsterdam · Mã đề 1188","code":"TOAN12-CK1-AMS-05","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-06","title":"Đề số 06 – Cuối học kì 1 Toán 12 (THPT Chuyên Ngoại Ngữ – Hà Nội)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Chuyên Ngoại Ngữ · Mã đề 102","code":"TOAN12-CK1-CNN-06","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-07","title":"Đề số 07 – Cuối học kì 1 Toán 12 (THPT Chuyên Lê Hồng Phong – TP.HCM)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Chuyên Lê Hồng Phong · Mã đề 1273","code":"TOAN12-CK1-LHP-07","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-08","title":"Đề số 08 – Cuối học kì 1 Toán 12 (THPT Thanh Miện – Hải Phòng)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Thanh Miện · Mã đề 1201","code":"TOAN12-CK1-TM-08","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-09","title":"Đề số 09 – Cuối học kì 1 Toán 12 (THPT Phan Ngọc Hiển – Cà Mau)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Phan Ngọc Hiển · Mã đề 101","code":"TOAN12-CK1-PNH-09","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-10","title":"Đề số 10 – Cuối học kì 1 Toán 12 (THCS & THPT Lương Thế Vinh – Hà Nội)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THCS & THPT Lương Thế Vinh · Mã đề 1201","code":"TOAN12-CK1-LTV-10","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-11","title":"Đề số 11 – Cuối học kì 1 Toán 12 (THPT Chu Văn An – An Giang)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Chu Văn An, An Giang · Mã đề 1061","code":"TOAN12-CK1-CVA-11","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-12","title":"Đề số 12 – Cuối học kì 1 Toán 12 (THPT Trần Phú – Hoàn Kiếm, Hà Nội)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Trần Phú – Hoàn Kiếm, Hà Nội · Mã đề 103","code":"TOAN12-CK1-TP-12","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-13","title":"Đề số 13 – Cuối học kì 1 Toán 12 (THPT Việt Đức – Hà Nội)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Việt Đức, Hà Nội · Mã đề 9653","code":"TOAN12-CK1-VD-13","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-14","title":"Đề số 14 – Cuối học kì 1 Toán 12 (THPT Phạm Hồng Thái – Hà Nội)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Phạm Hồng Thái, Hà Nội · Mã đề 1202","code":"TOAN12-CK1-PHT-14","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-15","title":"Đề số 15 – Cuối học kì 1 Toán 12 (THPT Nguyễn Thị Minh Khai – Hà Nội)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Nguyễn Thị Minh Khai, Hà Nội · Mã đề 2301","code":"TOAN12-CK1-NTMK-15","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-16","title":"Đề số 16 – Cuối học kì 1 Toán 12 (THPT Nguyễn Công Trứ – TP.HCM)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Nguyễn Công Trứ, TP Hồ Chí Minh · Mã đề 1201","code":"TOAN12-CK1-NCT-16","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-17","title":"Đề số 17 – Cuối học kì 1 Toán 12 (THPT Kiến An – Hải Phòng)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Kiến An – Hải Phòng · Mã đề 101","code":"TOAN12-CK1-KA-17","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-18","title":"Đề số 18 – Cuối học kì 1 Toán 12 (THPT Nhữ Văn Lan – Hải Phòng)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Nhữ Văn Lan – Hải Phòng · Mã đề 132","code":"TOAN12-CK1-NVL-18","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-19","title":"Đề số 19 – Cuối học kì 1 Toán 12 (THPT Lê Hồng Phong – Cà Mau)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Lê Hồng Phong – Cà Mau · Mã đề 201","code":"TOAN12-CK1-LHP-19","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-20","title":"Đề số 20 – Cuối học kì 1 Toán 12 (THPT B Trần Hưng Đạo – Ninh Bình)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT B Trần Hưng Đạo – Ninh Bình · Mã đề 1001","code":"TOAN12-CK1-THD-20","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-21","title":"Đề số 21 – Cuối học kì 1 Toán 12 (THPT Nguyễn Thị Minh Khai – Hà Tĩnh)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Nguyễn Thị Minh Khai – Hà Tĩnh · Mã đề 1201","code":"TOAN12-CK1-NTMK-21","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-22","title":"Đề số 22 – Cuối học kì 1 Toán 12 (THPT Quảng Trị – Quảng Trị)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Quảng Trị – Quảng Trị · Mã đề 1111","code":"TOAN12-CK1-QT-22","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-23","title":"Đề số 23 - Ôn tập Cuối HK1 Toán 12 (THPT số 1 Ngô Gia Tự - Đắk Lắk)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Lê Quốc Tuấn - FLASH STUDY","code":"121","questionCount":22,"_partSummary":"Phần I: 12 câu TN (3đ) · Phần II: 4 câu Đ/S (4đ) · Phần III: 6 câu TLN (3đ)","_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-24","title":"Đề số 24 - Ôn tập Cuối HK1 Toán 12 (THPT Hướng Hoá - Quảng Trị)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Lê Quốc Tuấn - FLASH STUDY","code":"0121","questionCount":22,"_partSummary":"Phần I: 12 câu TN (3đ) · Phần II: 4 câu Đ/S (4đ) · Phần III: 6 câu TLN (3đ)","_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-25","title":"Đề số 25 - Ôn tập Cuối HK1 Toán 12 (THPT số 1 Lê Hồng Phong - Đắk Lắk)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Lê Quốc Tuấn - FLASH STUDY","code":"2345","questionCount":22,"_partSummary":"Phần I: 12 câu TN (3đ) · Phần II: 4 câu Đ/S (4đ) · Phần III: 6 câu TLN (3đ)","_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-26","title":"Đề số 26 - Ôn tập Cuối HK1 Toán 12 (THPT Lê Trọng Tấn - TP HCM)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Lê Quốc Tuấn - FLASH STUDY","code":"121","questionCount":22,"_partSummary":"Phần I: 12 câu TN (3đ) · Phần II: 4 câu Đ/S (4đ) · Phần III: 6 câu TLN (3đ)","_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-27","title":"Đề số 27 - Ôn tập Cuối HK1 Toán 12 (THPT Marie Curie - TP HCM)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Lê Quốc Tuấn - FLASH STUDY","code":"1925","questionCount":22,"_partSummary":"Phần I: 12 câu TN (3đ) · Phần II: 4 câu Đ/S (4đ) · Phần III: 6 câu TLN (3đ)","_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-28","title":"Đề số 28 - Ôn tập Cuối HK1 Toán 12 (THPT Bùi Thị Xuân - TP HCM)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Lê Quốc Tuấn - FLASH STUDY","code":"3225","questionCount":22,"_partSummary":"Phần I: 12 câu TN (3đ) · Phần II: 4 câu Đ/S (4đ) · Phần III: 6 câu TLN (3đ)","_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-29","title":"Đề số 29 – Cuối học kì 1 Toán 12 (THPT Nguyễn Thị Minh Khai – TP.HCM)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Nguyễn Thị Minh Khai · Mã đề 9125","code":"TOAN12-CK1-NTMK-29","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-30","title":"Đề số 30 – Cuối học kì 1 Toán 12 (THPT Nguyễn Thượng Hiền – TP.HCM)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Nguyễn Thượng Hiền · Mã đề 0109","code":"TOAN12-CK1-NTH-30","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-31","title":"Đề số 31 – Cuối học kì 1 Toán 12 (THPT Thủ Đức – TP.HCM)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Thủ Đức · Mã đề 1203","code":"TOAN12-CK1-TD-31","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-32","title":"Đề số 32 – Cuối học kì 1 Toán 12 (THCS và THPT Bàu Hàm – Đồng Nai)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THCS và THPT Bàu Hàm · Mã đề 1235","code":"TOAN12-CK1-BH-32","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-33","title":"Đề số 33 – Cuối học kì 1 Toán 12 (THPT Cao Lãnh – Đồng Tháp)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Cao Lãnh · Mã đề 1234","code":"TOAN12-CK1-CL-33","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-t0362-de-34","title":"Đề số 34 – Cuối học kì 1 Toán 12 (THPT Quách Văn Phẩm – Cà Mau)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"THPT Quách Văn Phẩm · Mã đề 1252","code":"TOAN12-CK1-QVP-34","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập 34 Đề Sở GD&ĐT & Trường THPT Toàn quốc"},{"id":"toan12-ck1-empire-de-01","title":"Đề ôn thi Trúng Tủ Cuối học kì 1 — Toán 12 (Đề số 01 – Empire)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Hệ thống Giáo dục Empire","code":"TOAN12-CK1-EMP-01","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề Ôn Thi Trúng Tủ Cuối HK1 – Toán 12 (Empire)"},{"id":"toan12-ck1-empire-de-02","title":"Đề ôn thi Trúng Tủ Cuối học kì 1 — Toán 12 (Đề số 02 – Empire)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Hệ thống Giáo dục Empire","code":"TOAN12-CK1-EMP-02","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề Ôn Thi Trúng Tủ Cuối HK1 – Toán 12 (Empire)"},{"id":"toan12-ck1-empire-de-03","title":"Đề ôn thi Trúng Tủ Cuối học kì 1 — Toán 12 (Đề số 03 – Empire)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Hệ thống Giáo dục Empire","code":"TOAN12-CK1-EMP-03","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề Ôn Thi Trúng Tủ Cuối HK1 – Toán 12 (Empire)"},{"id":"toan12-ck1-empire-de-04","title":"Đề ôn thi Trúng Tủ Cuối học kì 1 — Toán 12 (Đề số 04 – Empire)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Hệ thống Giáo dục Empire","code":"TOAN12-CK1-EMP-04","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề Ôn Thi Trúng Tủ Cuối HK1 – Toán 12 (Empire)"},{"id":"toan12-ck1-empire-de-05","title":"Đề ôn thi Trúng Tủ Cuối học kì 1 — Toán 12 (Đề số 05 – Empire)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Hệ thống Giáo dục Empire","code":"TOAN12-CK1-EMP-05","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề Ôn Thi Trúng Tủ Cuối HK1 – Toán 12 (Empire)"},{"id":"toan12-ck1-empire-de-06","title":"Đề ôn thi Trúng Tủ Cuối học kì 1 — Toán 12 (Đề số 06 – Empire)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Hệ thống Giáo dục Empire","code":"TOAN12-CK1-EMP-06","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề Ôn Thi Trúng Tủ Cuối HK1 – Toán 12 (Empire)"},{"id":"toan12-ck1-empire-de-07","title":"Đề ôn thi Trúng Tủ Cuối học kì 1 — Toán 12 (Đề số 07 – Empire)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Hệ thống Giáo dục Empire","code":"TOAN12-CK1-EMP-07","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề Ôn Thi Trúng Tủ Cuối HK1 – Toán 12 (Empire)"},{"id":"toan12-ck1-empire-de-08","title":"Đề ôn thi Trúng Tủ Cuối học kì 1 — Toán 12 (Đề số 08 – Empire)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Hệ thống Giáo dục Empire","code":"TOAN12-CK1-EMP-08","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề Ôn Thi Trúng Tủ Cuối HK1 – Toán 12 (Empire)"},{"id":"toan12-ck1-empire-de-09","title":"Đề ôn thi Trúng Tủ Cuối học kì 1 — Toán 12 (Đề số 09 – Empire)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Hệ thống Giáo dục Empire","code":"TOAN12-CK1-EMP-09","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề Ôn Thi Trúng Tủ Cuối HK1 – Toán 12 (Empire)"},{"id":"toan12-ck1-empire-de-10","title":"Đề ôn thi Trúng Tủ Cuối học kì 1 — Toán 12 (Đề số 10 – Empire)","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":90,"author":"Hệ thống Giáo dục Empire","code":"TOAN12-CK1-EMP-10","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":12},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề Ôn Thi Trúng Tủ Cuối HK1 – Toán 12 (Empire)"},{"id":"ly12-ck1-vna-de-01","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 01 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-01","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-02","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 02 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-02","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-03","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 03 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-03","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-04","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 04 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-04","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-05","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 05 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-05","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-06","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 06 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-06","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-07","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 07 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-07","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-08","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 08 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-08","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-09","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 09 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-09","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-10","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 10 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-10","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-11","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 11 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-11","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-12","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 12 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-12","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-13","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 13 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-13","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-14","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 14 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-14","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"ly12-ck1-vna-de-15","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 15 – Thầy Vũ Ngọc Anh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Vũ Ngọc Anh (VNA)","code":"LY12-CK1-VNA-15","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề ôn tập Cuối HK1 – Vật lí 12 (Thầy Vũ Ngọc Anh)"},{"id":"hoa12-ck1-pvt-2026-01","title":"Đề ôn thi Cuối học kì 1 — Hóa học 12 2025–2026 (Đề số 01 – Thầy Phạm Văn Trọng)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-26-01","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ Đề ôn thi Cuối HK1 – Hóa học 12 2025–2026 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-2026-02","title":"Đề ôn thi Cuối học kì 1 — Hóa học 12 2025–2026 (Đề số 02 – Thầy Phạm Văn Trọng)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-26-02","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ Đề ôn thi Cuối HK1 – Hóa học 12 2025–2026 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-2026-03","title":"Đề ôn thi Cuối học kì 1 — Hóa học 12 2025–2026 (Đề số 03 – Thầy Phạm Văn Trọng)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-26-03","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ Đề ôn thi Cuối HK1 – Hóa học 12 2025–2026 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-2026-04","title":"Đề ôn thi Cuối học kì 1 — Hóa học 12 2025–2026 (Đề số 04 – Thầy Phạm Văn Trọng)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-26-04","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ Đề ôn thi Cuối HK1 – Hóa học 12 2025–2026 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-01","title":"Đề 01 – Sở GD&ĐT Nam Định (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-01","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-02","title":"Đề 02 – Sở GD&ĐT Bắc Giang (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-02","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-03","title":"Đề 03 – Sở GD&ĐT Bắc Ninh (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-03","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-04","title":"Đề 04 – THPT Chuyên Bến Tre (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-04","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-05","title":"Đề 05 – THPT Chuyên Hùng Vương, Gia Lai (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-05","questionCount":25,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":3}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-06","title":"Đề 06 – THPT Nguyễn Khuyến, Nam Định (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-06","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-07","title":"Đề 07 – Sở GD&ĐT Bình Dương (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-07","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-08","title":"Đề 08 – THPT Nguyễn Chí Thanh (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-08","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-09","title":"Đề 09 – THPT Phan Đình Phùng, Hà Nội (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-09","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-10","title":"Đề 10 – Sở GD&ĐT Cần Thơ (Đề tham khảo Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":60,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-10","questionCount":44,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":28},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":8},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":8}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-11","title":"Đề 11 – THPT Quỳnh Thọ, Hưng Yên (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-11","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-12","title":"Đề 12 – THPT Kim Bảng A, Ninh Bình (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-12","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-13","title":"Đề 13 – THPT Nghĩa Hưng B, Ninh Bình (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-13","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-14","title":"Đề 14 – Sở GD&ĐT Cần Thơ (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-14","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"hoa12-ck1-pvt-so-15","title":"Đề 15 – THPT Võ Nguyên Giáp, Quảng Ngãi (Cuối HK1 Hóa học 12)","subject":"hoa","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Thầy Phạm Văn Trọng","code":"HOA12-CK1-SO-15","questionCount":26,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":4}],"_lazy":true,"questions":[],"series":"Bộ 15 Đề Trường/Sở Cuối HK1 – Hóa học 12 (Thầy Phạm Văn Trọng)"},{"id":"tin12-thpt-nxb-de-01","title":"Đề thi thử Tốt nghiệp THPT số 1 — Môn Tin học 12 (Nhóm tác giả sách Giải mã kiến thức)","subject":"tin","grade":"12","term":"thpt","subType":"minh-hoa","duration":50,"author":"Nhóm tác giả sách Giải mã kiến thức","code":"THPT-TIN-01","_lazy":true,"questions":[],"series":"Đề minh họa TN THPT – Sách Giải mã kiến thức"},{"id":"tin12-thpt-nxb-de-02","title":"Đề thi thử Tốt nghiệp THPT số 2 — Môn Tin học 12 (Nhóm tác giả sách Giải mã kiến thức)","subject":"tin","grade":"12","term":"thpt","subType":"minh-hoa","duration":50,"author":"Nhóm tác giả sách Giải mã kiến thức","code":"THPT-TIN-02","_lazy":true,"questions":[],"series":"Đề minh họa TN THPT – Sách Giải mã kiến thức"},{"id":"tin12-thpt-nxb-de-03","title":"Đề thi thử Tốt nghiệp THPT số 3 — Môn Tin học 12 (Nhóm tác giả sách Giải mã kiến thức)","subject":"tin","grade":"12","term":"thpt","subType":"minh-hoa","duration":50,"author":"Nhóm tác giả sách Giải mã kiến thức","code":"THPT-TIN-03","_lazy":true,"questions":[],"series":"Đề minh họa TN THPT – Sách Giải mã kiến thức"},{"id":"tin12-thpt-nxb-de-04","title":"Đề thi thử Tốt nghiệp THPT số 4 — Môn Tin học 12 (Nhóm tác giả sách Giải mã kiến thức)","subject":"tin","grade":"12","term":"thpt","subType":"minh-hoa","duration":50,"author":"Nhóm tác giả sách Giải mã kiến thức","code":"THPT-TIN-04","_lazy":true,"questions":[],"series":"Đề minh họa TN THPT – Sách Giải mã kiến thức"},{"id":"tin12-thpt-nxb-de-05","title":"Đề thi thử Tốt nghiệp THPT số 5 — Môn Tin học 12 (Nhóm tác giả sách Giải mã kiến thức)","subject":"tin","grade":"12","term":"thpt","subType":"minh-hoa","duration":50,"author":"Nhóm tác giả sách Giải mã kiến thức","code":"THPT-TIN-05","_lazy":true,"questions":[],"series":"Đề minh họa TN THPT – Sách Giải mã kiến thức"},{"id":"tin12-thpt-nxb-de-06","title":"Đề thi thử Tốt nghiệp THPT số 6 — Môn Tin học 12 (Nhóm tác giả sách Giải mã kiến thức)","subject":"tin","grade":"12","term":"thpt","subType":"minh-hoa","duration":50,"author":"Nhóm tác giả sách Giải mã kiến thức","code":"THPT-TIN-06","_lazy":true,"questions":[],"series":"Đề minh họa TN THPT – Sách Giải mã kiến thức"},{"id":"tin12-thpt-so-an-giang","title":"Đề thi thử Tốt nghiệp THPT — Sở GD&ĐT An Giang (Mã 0801)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT An Giang","code":"0801","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-vung-tau","title":"Đề thi thử Tốt nghiệp THPT — Sở GD&ĐT Bà Rịa - Vũng Tàu (Mã VT02)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Bà Rịa - Vũng Tàu","code":"VT02","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-binh-phuoc","title":"Đề thi thử Tốt nghiệp THPT 2025 – Sở GD&ĐT Bình Phước","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Bình Phước","code":"BP25","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-bac-giang","title":"Đề thi thử Tốt nghiệp THPT 2025 – Sở GD&ĐT Bắc Giang","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Bắc Giang","code":"BG25","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-ha-noi","title":"Đề thi thử Tốt nghiệp THPT 2025 – Sở GD&ĐT Hà Nội","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Hà Nội","code":"HN25","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-ha-tinh","title":"Đề thi thử Tốt nghiệp THPT — Sở GD&ĐT Hà Tĩnh (Mã 0901)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Hà Tĩnh","code":"0901","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-hau-giang","title":"Đề thi thử Tốt nghiệp THPT 2025 (Lần 1) – Sở GD&ĐT Hậu Giang","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Hậu Giang","code":"HG01","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-nam-dinh","title":"Đề thi thử Tốt nghiệp THPT 2025 (Lần 2) – Sở GD&ĐT Nam Định","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Nam Định","code":"1901","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-nghe-an","title":"Đề thi thử Tốt nghiệp THPT 2025 – Sở GD&ĐT Nghệ An","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Nghệ An","code":"NA25","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-ninh-binh","title":"Đề thi thử Tốt nghiệp THPT 2025 – Sở GD&ĐT Ninh Bình","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Ninh Bình","code":"0501","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-ninh-thuan","title":"Đề thi thử Tốt nghiệp THPT 2025 – Sở GD&ĐT Ninh Thuận","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Ninh Thuận","code":"NT25","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-phu-yen","title":"Đề thi thử Tốt nghiệp THPT — Sở GD&ĐT Phú Yên (Mã 0506)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Phú Yên","code":"0506","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-quang-nam","title":"Đề thi thử Tốt nghiệp THPT — Sở GD&ĐT Quảng Nam (Mã 1201)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT Quảng Nam","code":"1201","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-thpt-so-hue","title":"Đề thi thử Tốt nghiệp THPT — Sở GD&ĐT TP. Huế (Mã HUE1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Sở GD&ĐT TP. Huế","code":"HUE1","_lazy":true,"questions":[],"series":"Đề thi thử TN THPT – Các Sở GD&ĐT Toàn quốc"},{"id":"tin12-ck1-bai-01","title":"Bài 1: Làm quen với Trí tuệ nhân tạo","subject":"tin","grade":"12","term":"ck1","subType":"on-tap","duration":45,"author":"Tổ Tin học – Ôn tập Cuối HK1","code":"TIN12-CK1-B01","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":20},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":10}],"_lazy":true,"questions":[],"series":"Ôn tập Cuối HK1 – Tin học 12 (Bài 1–10)"},{"id":"tin12-ck1-bai-02","title":"Bài 2: Trí tuệ nhân tạo và cuộc sống","subject":"tin","grade":"12","term":"ck1","subType":"on-tap","duration":40,"author":"Tổ Tin học – Ôn tập Cuối HK1","code":"TIN12-CK1-B02","questionCount":25,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":15},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":10}],"_lazy":true,"questions":[],"series":"Ôn tập Cuối HK1 – Tin học 12 (Bài 1–10)"},{"id":"tin12-ck1-bai-03","title":"Bài 3: Giao tiếp và tính nhân văn trong ứng xử trên không gian mạng","subject":"tin","grade":"12","term":"ck1","subType":"on-tap","duration":45,"author":"Tổ Tin học – Ôn tập Cuối HK1","code":"TIN12-CK1-B03","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":20},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":10}],"_lazy":true,"questions":[],"series":"Ôn tập Cuối HK1 – Tin học 12 (Bài 1–10)"},{"id":"tin12-ck1-bai-04","title":"Bài 4: HTML và cấu trúc trang web","subject":"tin","grade":"12","term":"ck1","subType":"on-tap","duration":45,"author":"Tổ Tin học – Ôn tập Cuối HK1","code":"TIN12-CK1-B04","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":20},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":10}],"_lazy":true,"questions":[],"series":"Ôn tập Cuối HK1 – Tin học 12 (Bài 1–10)"},{"id":"tin12-ck1-bai-05","title":"Bài 5: Định dạng văn bản trong HTML","subject":"tin","grade":"12","term":"ck1","subType":"on-tap","duration":45,"author":"Tổ Tin học – Ôn tập Cuối HK1","code":"TIN12-CK1-B05","questionCount":32,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":20},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":12}],"_lazy":true,"questions":[],"series":"Ôn tập Cuối HK1 – Tin học 12 (Bài 1–10)"},{"id":"tin12-ck1-bai-06","title":"Bài 6: Tạo danh sách, bảng trong HTML","subject":"tin","grade":"12","term":"ck1","subType":"on-tap","duration":45,"author":"Tổ Tin học – Ôn tập Cuối HK1","code":"TIN12-CK1-B06","questionCount":32,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":22},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":10}],"_lazy":true,"questions":[],"series":"Ôn tập Cuối HK1 – Tin học 12 (Bài 1–10)"},{"id":"tin12-ck1-bai-07","title":"Bài 7: Tạo liên kết trong HTML","subject":"tin","grade":"12","term":"ck1","subType":"on-tap","duration":45,"author":"Tổ Tin học – Ôn tập Cuối HK1","code":"TIN12-CK1-B07","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":20},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":10}],"_lazy":true,"questions":[],"series":"Ôn tập Cuối HK1 – Tin học 12 (Bài 1–10)"},{"id":"tin12-ck1-bai-08","title":"Bài 8: Chèn tệp tin đa phương tiện và khung nội tuyến vào trang web","subject":"tin","grade":"12","term":"ck1","subType":"on-tap","duration":45,"author":"Tổ Tin học – Ôn tập Cuối HK1","code":"TIN12-CK1-B08","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":20},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":10}],"_lazy":true,"questions":[],"series":"Ôn tập Cuối HK1 – Tin học 12 (Bài 1–10)"},{"id":"tin12-ck1-bai-09","title":"Bài 9: Tạo biểu mẫu (HTML)","subject":"tin","grade":"12","term":"ck1","subType":"on-tap","duration":35,"author":"Tổ Tin học – Ôn tập Cuối HK1","code":"TIN12-CK1-B09","questionCount":20,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":16},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4}],"_lazy":true,"questions":[],"series":"Ôn tập Cuối HK1 – Tin học 12 (Bài 1–10)"},{"id":"tin12-ck1-bai-10","title":"Bài 10: Khái niệm, vai trò của CSS","subject":"tin","grade":"12","term":"ck1","subType":"on-tap","duration":45,"author":"Tổ Tin học – Ôn tập Cuối HK1","code":"TIN12-CK1-B10","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":20},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":10}],"_lazy":true,"questions":[],"series":"Ôn tập Cuối HK1 – Tin học 12 (Bài 1–10)"},{"id":"sinh12-ck1-dt-nst-01","title":"Đề KSCL Di truyền NST số 01 — Ôn tập Cuối học kì 1 Sinh học 12","subject":"sinh","grade":"12","term":"ck1","subType":"on-tap","duration":60,"author":"Sinh học 12 · Ôn tập CK1","code":"SINH12-NST-01","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Chuyên đề Di truyền Nhiễm sắc thể – Sinh học 12"},{"id":"sinh12-ck1-dt-nst-02","title":"Đề KSCL Di truyền NST số 02 — Ôn tập Cuối học kì 1 Sinh học 12","subject":"sinh","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Sinh học 12 · Ôn tập CK1","code":"SINH12-NST-02","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Chuyên đề Di truyền Nhiễm sắc thể – Sinh học 12"},{"id":"sinh12-ck1-dt-pt-01","title":"Đề Tổng ôn Di truyền phân tử số 01 — Ôn tập Cuối học kì 1 Sinh học 12","subject":"sinh","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Sinh học 12 · Ôn tập CK1","code":"SINH12-PT-01","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Chuyên đề Di truyền Phân tử – Sinh học 12"},{"id":"sinh12-ck1-dt-pt-02","title":"Đề KSCL Di truyền phân tử số 02 — Ôn tập Cuối học kì 1 Sinh học 12","subject":"sinh","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Sinh học 12 · Ôn tập CK1","code":"SINH12-PT-02","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Chuyên đề Di truyền Phân tử – Sinh học 12"},{"id":"ly12-ck1-ipclass-de-01","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 01 – IPclass 2026–2027)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"IPclass · Infinity Physics","code":"LY12-IPC-01","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề ôn tập Cuối HK1 – Vật lí 12 (IPclass 2026–2027)"},{"id":"ly12-ck1-ipclass-de-02","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 02 – Sở Bắc Ninh)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Sở GD&ĐT Bắc Ninh · IPclass","code":"LY12-IPC-02","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề ôn tập Cuối HK1 – Vật lí 12 (IPclass 2026–2027)"},{"id":"ly12-ck1-ipclass-de-03","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 03 – THPT số 1 Ngô Gia Tự, Đắk Lắk)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"THPT số 1 Ngô Gia Tự · IPclass","code":"LY12-IPC-03","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề ôn tập Cuối HK1 – Vật lí 12 (IPclass 2026–2027)"},{"id":"ly12-ck1-ipclass-de-04","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 04 – IPclass 2026–2027)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"IPclass · Infinity Physics","code":"LY12-IPC-04","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề ôn tập Cuối HK1 – Vật lí 12 (IPclass 2026–2027)"},{"id":"ly12-ck1-ipclass-de-05","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 05 – THPT Thanh Miện II, Hải Phòng)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"THPT Thanh Miện II · IPclass","code":"LY12-IPC-05","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề ôn tập Cuối HK1 – Vật lí 12 (IPclass 2026–2027)"},{"id":"ly12-ck1-ipclass-de-06","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 06 – IPclass 2026–2027)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"IPclass · Infinity Physics","code":"LY12-IPC-06","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề ôn tập Cuối HK1 – Vật lí 12 (IPclass 2026–2027)"},{"id":"ly12-ck1-ipclass-de-07","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 07 – THPT Xuân Phương, Hà Nội)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"THPT Xuân Phương · IPclass","code":"LY12-IPC-07","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề ôn tập Cuối HK1 – Vật lí 12 (IPclass 2026–2027)"},{"id":"ly12-ck1-ipclass-de-08","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 08 – IPclass 2026–2027)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"IPclass · Infinity Physics","code":"LY12-IPC-08","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề ôn tập Cuối HK1 – Vật lí 12 (IPclass 2026–2027)"},{"id":"ly12-ck1-ipclass-de-09","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 09 – THPT Trần Phú & Yên Lạc 2, Phú Thọ)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"THPT Trần Phú, Yên Lạc 2 · IPclass","code":"LY12-IPC-09","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":18},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề ôn tập Cuối HK1 – Vật lí 12 (IPclass 2026–2027)"},{"id":"ly12-ck1-ipclass-de-10","title":"Đề ôn tập Cuối học kì 1 — Vật lí 12 (Đề số 10 – THPT Lương Thế Vinh, TP.HCM)","subject":"ly","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"THPT Lương Thế Vinh HCM · IPclass","code":"LY12-IPC-10","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":16},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":2},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":4}],"_lazy":true,"questions":[],"series":"Bộ 10 Đề ôn tập Cuối HK1 – Vật lí 12 (IPclass 2026–2027)"},{"id":"toan12-ck1-wisdemy-cd-01","title":"Đề cương Cuối HK1 Toán 12 — Chuyên đề 1 (Dạng 1–3): Tính đơn điệu & Cực trị từ BBT, Đồ thị","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":45,"author":"Wisdemy · Giải chi tiết","code":"TOAN12-WIS-01","questionCount":22,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":14},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":3},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":5}],"_lazy":true,"questions":[],"series":"Đề cương Ôn tập Cuối HK1 – Toán 12 (Wisdemy · 114 câu giải chi tiết)"},{"id":"toan12-ck1-wisdemy-cd-02","title":"Đề cương Cuối HK1 Toán 12 — Chuyên đề 2 (Dạng 4–6): Cực trị & GTLN – GTNN của hàm số","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":45,"author":"Wisdemy · Giải chi tiết","code":"TOAN12-WIS-02","questionCount":21,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":11},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Đề cương Ôn tập Cuối HK1 – Toán 12 (Wisdemy · 114 câu giải chi tiết)"},{"id":"toan12-ck1-wisdemy-cd-03","title":"Đề cương Cuối HK1 Toán 12 — Chuyên đề 3 (Dạng 7–8): Bài toán tối ưu thực tế & Đường tiệm cận","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Wisdemy · Giải chi tiết","code":"TOAN12-WIS-03","questionCount":20,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":7},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":9}],"_lazy":true,"questions":[],"series":"Đề cương Ôn tập Cuối HK1 – Toán 12 (Wisdemy · 114 câu giải chi tiết)"},{"id":"toan12-ck1-wisdemy-cd-04","title":"Đề cương Cuối HK1 Toán 12 — Chuyên đề 4 (Dạng 9–10): Nhận dạng đồ thị & Sự tương giao","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":40,"author":"Wisdemy · Giải chi tiết","code":"TOAN12-WIS-04","questionCount":16,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":10},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":2},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":4}],"_lazy":true,"questions":[],"series":"Đề cương Ôn tập Cuối HK1 – Toán 12 (Wisdemy · 114 câu giải chi tiết)"},{"id":"toan12-ck1-wisdemy-cd-05","title":"Đề cương Cuối HK1 Toán 12 — Chuyên đề 5 (Dạng 11–13): Vectơ & Hệ trục tọa độ Oxyz","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":50,"author":"Wisdemy · Giải chi tiết","code":"TOAN12-WIS-05","questionCount":21,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":11},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":6}],"_lazy":true,"questions":[],"series":"Đề cương Ôn tập Cuối HK1 – Toán 12 (Wisdemy · 114 câu giải chi tiết)"},{"id":"toan12-ck1-wisdemy-cd-06","title":"Đề cương Cuối HK1 Toán 12 — Chuyên đề 6 (Dạng 14–15): Mẫu số liệu ghép nhóm","subject":"toan","grade":"12","term":"ck1","subType":"on-tap","duration":35,"author":"Wisdemy · Giải chi tiết","code":"TOAN12-WIS-06","questionCount":14,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":8},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":2},{"type":"short","label":"PHẦN III - TRẢ LỜI NGẮN","count":4}],"_lazy":true,"questions":[],"series":"Đề cương Ôn tập Cuối HK1 – Toán 12 (Wisdemy · 114 câu giải chi tiết)"},{"id":"tin12-thpt-vl26-thpt-chuyen-ben-tre","title":"Đề thi thử TN THPT 2026 Tin học — THPT Chuyên Bến Tre","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Chuyên Bến Tre · Sở GD&ĐT Vĩnh Long","code":"VL26-01","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-nguyen-thi-inh","title":"Đề thi thử TN THPT 2026 Tin học — THPT Nguyễn Thị Định","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Nguyễn Thị Định · Sở GD&ĐT Vĩnh Long","code":"VL26-02","questionCount":23,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":21},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":2}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-ca-van-thinh","title":"Đề thi thử TN THPT 2026 Tin học — THPT Ca Văn Thỉnh","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Ca Văn Thỉnh · Sở GD&ĐT Vĩnh Long","code":"VL26-03","questionCount":29,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":23},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-vinh-long","title":"Đề thi thử TN THPT 2026 Tin học — THPT Vĩnh Long","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Vĩnh Long · Sở GD&ĐT Vĩnh Long","code":"VL26-04","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-tt-gdnn-gdtx-phu-tuc","title":"Đề thi thử TN THPT 2026 Tin học — TT GDNN-GDTX Phú Túc","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"TT GDNN-GDTX Phú Túc · Sở GD&ĐT Vĩnh Long","code":"VL26-05","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-tap-son-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Tập Sơn (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Tập Sơn · Sở GD&ĐT Vĩnh Long","code":"VL26-06","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-nguyen-ngoc-thang-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Nguyễn Ngọc Thăng (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Nguyễn Ngọc Thăng · Sở GD&ĐT Vĩnh Long","code":"VL26-07","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-truong-thuc-hanh-su-pham-mt1","title":"Đề thi thử TN THPT 2026 Tin học — Trường Thực hành Sư phạm (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"Trường Thực hành Sư phạm · Sở GD&ĐT Vĩnh Long","code":"VL26-08","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thcs-thpt-hieu-nhon-mt4","title":"Đề thi thử TN THPT 2026 Tin học — THCS & THPT Hiếu Nhơn (MT4)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THCS & THPT Hiếu Nhơn · Sở GD&ĐT Vĩnh Long","code":"VL26-09","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-hieu-phung-mt4","title":"Đề thi thử TN THPT 2026 Tin học — THPT Hiếu Phụng (MT4)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Hiếu Phụng · Sở GD&ĐT Vĩnh Long","code":"VL26-10","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thcs-thpt-thanh-binh-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THCS & THPT Thanh Bình (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THCS & THPT Thanh Bình · Sở GD&ĐT Vĩnh Long","code":"VL26-11","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-truong-vinh-ky-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Trương Vĩnh Ký (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Trương Vĩnh Ký · Sở GD&ĐT Vĩnh Long","code":"VL26-12","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-thanh-phuoc-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Thạnh Phước (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Thạnh Phước · Sở GD&ĐT Vĩnh Long","code":"VL26-13","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-binh-minh-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Bình Minh (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Bình Minh · Sở GD&ĐT Vĩnh Long","code":"VL26-14","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-che-guevara-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Che Guevara (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Che Guevara · Sở GD&ĐT Vĩnh Long","code":"VL26-15","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-suong-nguyet-anh-mt3","title":"Đề thi thử TN THPT 2026 Tin học — THPT Sương Nguyệt Anh (MT3)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Sương Nguyệt Anh · Sở GD&ĐT Vĩnh Long","code":"VL26-16","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-phong-phu-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Phong Phú (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Phong Phú · Sở GD&ĐT Vĩnh Long","code":"VL26-17","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-tan-ke-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Tán Kế (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Tán Kế · Sở GD&ĐT Vĩnh Long","code":"VL26-18","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-phan-liem-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Phan Liêm (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Phan Liêm · Sở GD&ĐT Vĩnh Long","code":"VL26-19","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-trung-vuong-mt3","title":"Đề thi thử TN THPT 2026 Tin học — THPT Trưng Vương (MT3)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Trưng Vương · Sở GD&ĐT Vĩnh Long","code":"VL26-20","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":4}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-ham-giang-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Hàm Giang (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Hàm Giang · Sở GD&ĐT Vĩnh Long","code":"VL26-21","questionCount":29,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":5}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-vu-inh-lieu-ban-2","title":"Đề thi thử TN THPT 2026 Tin học — THPT Vũ Đình Liệu (Bản 2)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Vũ Đình Liệu (Bản 2) · Sở GD&ĐT Vĩnh Long","code":"VL26-22","questionCount":29,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":23},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-vu-inh-lieu","title":"Đề thi thử TN THPT 2026 Tin học — THPT Vũ Đình Liệu","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Vũ Đình Liệu · Sở GD&ĐT Vĩnh Long","code":"VL26-23","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-nguyen-thong","title":"Đề thi thử TN THPT 2026 Tin học — THPT Nguyễn Thông","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Nguyễn Thông · Sở GD&ĐT Vĩnh Long","code":"VL26-24","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-huynh-tan-phat","title":"Đề thi thử TN THPT 2026 Tin học — THPT Huỳnh Tấn Phát","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Huỳnh Tấn Phát · Sở GD&ĐT Vĩnh Long","code":"VL26-25","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-long-khanh-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Long Khánh (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Long Khánh · Sở GD&ĐT Vĩnh Long","code":"VL26-26","questionCount":27,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":21},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-le-thanh-mung-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Lê Thanh Mừng (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Lê Thanh Mừng · Sở GD&ĐT Vĩnh Long","code":"VL26-27","questionCount":29,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":23},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-le-hoai-on-mt4","title":"Đề thi thử TN THPT 2026 Tin học — THPT Lê Hoài Đôn (MT4)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Lê Hoài Đôn · Sở GD&ĐT Vĩnh Long","code":"VL26-28","questionCount":29,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":5}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-nguyen-trai-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Nguyễn Trãi (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Nguyễn Trãi · Sở GD&ĐT Vĩnh Long","code":"VL26-29","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-nguyen-van-hai-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Nguyễn Văn Hai (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Nguyễn Văn Hai · Sở GD&ĐT Vĩnh Long","code":"VL26-30","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-nguyen-ang-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Nguyễn Đáng (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Nguyễn Đáng · Sở GD&ĐT Vĩnh Long","code":"VL26-31","questionCount":29,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":23},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-nguyen-inh-chieu","title":"Đề thi thử TN THPT 2026 Tin học — THPT Nguyễn Đình Chiểu","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Nguyễn Đình Chiểu · Sở GD&ĐT Vĩnh Long","code":"VL26-32","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-nguyen-hue-mt4","title":"Đề thi thử TN THPT 2026 Tin học — THPT Nguyễn Huệ (MT4)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Nguyễn Huệ · Sở GD&ĐT Vĩnh Long","code":"VL26-33","questionCount":29,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":23},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-phan-van-tri-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Phan Văn Trị (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Phan Văn Trị · Sở GD&ĐT Vĩnh Long","code":"VL26-34","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-pham-thai-buong-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Phạm Thái Bường (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Phạm Thái Bường · Sở GD&ĐT Vĩnh Long","code":"VL26-35","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-phan-thanh-gian","title":"Đề thi thử TN THPT 2026 Tin học — THPT Phan Thanh Giản","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Phan Thanh Giản · Sở GD&ĐT Vĩnh Long","code":"VL26-36","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-tam-ngai-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Tam Ngãi (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Tam Ngãi · Sở GD&ĐT Vĩnh Long","code":"VL26-37","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-tra-on-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Trà Ôn (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Trà Ôn · Sở GD&ĐT Vĩnh Long","code":"VL26-38","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-tran-van-kiet","title":"Đề thi thử TN THPT 2026 Tin học — THPT Trần Văn Kiết","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Trần Văn Kiết · Sở GD&ĐT Vĩnh Long","code":"VL26-39","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-tran-van-long-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Trần Văn Long (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Trần Văn Long · Sở GD&ĐT Vĩnh Long","code":"VL26-40","questionCount":29,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":5}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-vinh-xuan-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Vĩnh Xuân (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Vĩnh Xuân · Sở GD&ĐT Vĩnh Long","code":"VL26-41","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-vo-van-kiet-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Võ Văn Kiệt (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Võ Văn Kiệt · Sở GD&ĐT Vĩnh Long","code":"VL26-42","questionCount":29,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":23},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-cho-lach","title":"Đề thi thử TN THPT 2026 Tin học — THPT Chợ Lách","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Chợ Lách · Sở GD&ĐT Vĩnh Long","code":"VL26-43","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-tt-gdnn-gdtx-ba-tri","title":"Đề thi thử TN THPT 2026 Tin học — TT GDNN-GDTX Ba Tri","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"TT GDNN-GDTX Ba Tri · Sở GD&ĐT Vĩnh Long","code":"VL26-44","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":22},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thcs-thpt-long-phu-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THCS & THPT Long Phú (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THCS & THPT Long Phú · Sở GD&ĐT Vĩnh Long","code":"VL26-45","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":22},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thcs-thpt-my-thuan-mt4","title":"Đề thi thử TN THPT 2026 Tin học — THCS & THPT Mỹ Thuận (MT4)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THCS & THPT Mỹ Thuận · Sở GD&ĐT Vĩnh Long","code":"VL26-46","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-tran-truong-sinh","title":"Đề thi thử TN THPT 2026 Tin học — THPT Trần Trường Sinh","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Trần Trường Sinh · Sở GD&ĐT Vĩnh Long","code":"VL26-47","questionCount":30,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":24},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-vo-truong-toan","title":"Đề thi thử TN THPT 2026 Tin học — THPT Võ Trường Toản","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Võ Trường Toản · Sở GD&ĐT Vĩnh Long","code":"VL26-48","questionCount":29,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":23},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-phan-ngoc-tong","title":"Đề thi thử TN THPT 2026 Tin học — THPT Phan Ngọc Tòng","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Phan Ngọc Tòng · Sở GD&ĐT Vĩnh Long","code":"VL26-49","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":22},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"},{"id":"tin12-thpt-vl26-thpt-cau-ke-mt1","title":"Đề thi thử TN THPT 2026 Tin học — THPT Cầu Kè (MT1)","subject":"tin","grade":"12","term":"thpt","subType":"truong-so","duration":50,"author":"THPT Cầu Kè · Sở GD&ĐT Vĩnh Long","code":"VL26-50","questionCount":28,"_partSummary":[{"type":"mcq","label":"PHẦN I - TRẮC NGHIỆM","count":22},{"type":"tf","label":"PHẦN II - ĐÚNG SAI","count":6}],"_lazy":true,"questions":[],"series":"Tuyển tập Đề thi thử TN THPT 2026 Tin học – Các trường tỉnh Vĩnh Long"}];
      const SEALED_STORAGE_KEYS = new Set([
        STORAGE_KEYS.USER,
        STORAGE_KEYS.ACCOUNTS,
        STORAGE_KEYS.HISTORY
      ]);
      function computeStorageSeal(key, raw) {
        if (typeof sha256Hex !== 'function') return '';
        return sha256Hex('dkschool_seal_v1::' + key + '::' + raw);
      }

      function safeGet(key, fallback) {
        try {
          const raw = localStorage.getItem(key);
          if (!raw) return fallback;
          if (SEALED_STORAGE_KEYS.has(key) && typeof sha256Hex === 'function') {
            const savedSig = localStorage.getItem(key + '__sig');
            const expectedSig = computeStorageSeal(key, raw);
            if (savedSig && savedSig !== expectedSig) {
              // Tampering detected in localStorage -> discard tampered data
              localStorage.removeItem(key);
              localStorage.removeItem(key + '__sig');
              return fallback;
            }
            if (!savedSig) {
              // First migration: seal existing benign data
              try { localStorage.setItem(key + '__sig', expectedSig); } catch (e) {}
            }
          }
          return JSON.parse(raw);
        } catch (e) {
          return fallback;
        }
      }

      function saveTeacherDraft() {
        safeSet(STORAGE_KEYS.TEACHER_DRAFT, state.teacherDraft);
      }

      function safeSet(key, val) {
        try {
          const raw = JSON.stringify(val);
          localStorage.setItem(key, raw);
          if (SEALED_STORAGE_KEYS.has(key) && typeof sha256Hex === 'function') {
            localStorage.setItem(key + '__sig', computeStorageSeal(key, raw));
          }
        } catch (e) {}
        if (typeof mysqlApi !== 'undefined' && mysqlApi.ready) {
          if (key === STORAGE_KEYS.ACCOUNTS && Array.isArray(val)) mysqlApi.post('/api/accounts/bulk', { accounts: val });
          else if (key === STORAGE_KEYS.CUSTOM_EXAMS && Array.isArray(val)) mysqlApi.post('/api/exams/sync', { exams: val });
          else if (key === STORAGE_KEYS.ANNOUNCEMENT) mysqlApi.post('/api/announcement', { announcement: val || null });
          else if (key === STORAGE_KEYS.CLASSES && Array.isArray(val)) mysqlApi.post('/api/classes/sync', { classes: val });
          else if (key === STORAGE_KEYS.ROOMS && Array.isArray(val)) mysqlApi.post('/api/rooms/sync', { rooms: val });
          else if (key === STORAGE_KEYS.MEETING_LINK) mysqlApi.post('/api/meeting-link', { meetingLink: val || '' });
          else if (key === STORAGE_KEYS.FORUM && Array.isArray(val)) mysqlApi.post('/api/forum/sync', { posts: val });
        }
      }


      // =========================================================
      // 1S. SECURITY HARDENING (SHA-256 HASHING, ANTI-LEAK & RATE LIMIT)
      // =========================================================
      const PW_SALT = 'dkschool_v4_salt::';
      const loginGuard = { fails: 0, lockedUntil: 0 };

      // Pure-JS SHA-256 so hashing works identically on https://, localhost, and file://
      function sha256Hex(asciiStr) {
        const bytes = new TextEncoder().encode(asciiStr);
        const K = [
          0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
          0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
          0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
          0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
          0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
          0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
          0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
          0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
        ];
        const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
        const bitLen = bytes.length * 8;
        const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
        const buf = new Uint8Array(padLen);
        buf.set(bytes);
        buf[bytes.length] = 0x80;
        const dv = new DataView(buf.buffer);
        dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
        dv.setUint32(padLen - 4, bitLen >>> 0, false);
        const w = new Uint32Array(64);
        const rotr = (x, n) => (x >>> n) | (x << (32 - n));
        for (let off = 0; off < padLen; off += 64) {
          for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
          for (let i = 16; i < 64; i++) {
            const s0 = rotr(w[i-15], 7) ^ rotr(w[i-15], 18) ^ (w[i-15] >>> 3);
            const s1 = rotr(w[i-2], 17) ^ rotr(w[i-2], 19) ^ (w[i-2] >>> 10);
            w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0;
          }
          let [a, b, c, d, e, f, g, h] = H;
          for (let i = 0; i < 64; i++) {
            const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ (~e & g);
            const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
            const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (S0 + maj) >>> 0;
            h = g; g = f; f = e; e = (d + t1) >>> 0;
            d = c; c = b; b = a; a = (t1 + t2) >>> 0;
          }
          H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
          H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
        }
        return H.map(x => x.toString(16).padStart(8, '0')).join('');
      }

      function hashPassword(pw) {
        return sha256Hex(PW_SALT + String(pw || ''));
      }

      function verifyAccountPassword(acc, plainPw) {
        if (!acc) return false;
        if (acc.passwordHash) return acc.passwordHash === hashPassword(plainPw);
        if (acc.password) return acc.password === plainPw;
        return false;
      }

      function sanitizeSessionUser(u) {
        if (!u) return null;
        const clone = { ...u };
        delete clone.password;
        delete clone.passwordHash;
        delete clone.phone;
        return clone;
      }

      function safeExternalUrl(url) {
        const s = String(url || '').trim();
        if (/^https?:\/\//i.test(s)) return s;
        return '';
      }

      function clearSensitiveSessionData() {
        if (mysqlApi.ready) mysqlApi.logout().catch(() => {});
        state.user = null;
        state.lastResult = null;
        state.examScratchpad = '';
        if (cloud.ready) {
          state.mistakes = [];
          state.history = [];
          state.bookmarks = [];
          state.topicStats = {};
          state.accounts = [];
        }
        clearExamAutosave();
        safeSet(STORAGE_KEYS.USER, null);
      }

      // =========================================================
      // 1A. SINGLE-DEVICE SESSION ENGINE (1 TÀI KHOẢN / 1 THIẾT BỊ)
      // =========================================================
      const TAB_SESSION_KEY = 'dkschool_tab_session_v3';
      let isForcingSignOut = false;

      function getDeviceLabel() {
        const ua = navigator.userAgent || '';
        if (/iPhone|iPad|iPod/i.test(ua)) return 'iPhone / iPad';
        if (/Android/i.test(ua)) return 'Điện thoại Android';
        if (/Mac OS X/i.test(ua)) return 'Máy tính macOS';
        if (/Windows/i.test(ua)) return 'Máy tính Windows';
        return 'Trình duyệt web';
      }

      function createFreshSessionToken() {
        const tok = 'sess-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
        try { sessionStorage.setItem(TAB_SESSION_KEY, tok); } catch (e) {}
        return tok;
      }

      function getCurrentDeviceSessionToken() {
        try { return sessionStorage.getItem(TAB_SESSION_KEY) || ''; } catch (e) { return ''; }
      }

      function setCurrentDeviceSessionToken(tok) {
        try {
          if (tok) sessionStorage.setItem(TAB_SESSION_KEY, tok);
          else sessionStorage.removeItem(TAB_SESSION_KEY);
        } catch (e) {}
      }

      async function handleForceSignOutOtherDevice(remoteDevice) {
        if (isForcingSignOut) return;
        isForcingSignOut = true;
        try {
          if (cloud.unsubSession) { cloud.unsubSession(); cloud.unsubSession = null; }
          clearInterval(timerInterval);
          if (state.examSession) {
            saveExamAutosave();
            state.examSession.allowExitFullscreen = true;
            state.examSession = null;
            exitExamFullscreen();
          }
          clearSensitiveSessionData();
          setCurrentDeviceSessionToken('');
          if (cloud.ready && cloud.auth && cloud.auth.currentUser) {
            try { await cloud.sdk.signOut(cloud.auth); } catch (e) {}
          }
          state.view = 'dashboard';
          updateHeaderUI();
          render();
          const devText = remoteDevice ? ` (${remoteDevice})` : '';
          openConfirm(
            'Tài khoản đã đăng nhập trên thiết bị khác',
            `Tài khoản của bạn vừa được đăng nhập trên một thiết bị khác${devText}. Mỗi tài khoản DKSCHOOL chỉ được sử dụng trên 1 thiết bị tại một thời điểm nên thiết bị này đã tự động đăng xuất.`,
            () => openAuthModal('login')
          );
        } finally {
          setTimeout(() => { isForcingSignOut = false; }, 1000);
        }
      }

      // Local multi-tab single-device enforcement
      window.addEventListener('storage', (e) => {
        if (cloud.ready || e.key !== STORAGE_KEYS.ACTIVE_SESSIONS || !state.user) return;
        const sessions = safeGet(STORAGE_KEYS.ACTIVE_SESSIONS, {});
        const rec = sessions[state.user.id];
        const myTok = getCurrentDeviceSessionToken();
        if (rec && rec.token && myTok && rec.token !== myTok) {
          handleForceSignOutOtherDevice(rec.device);
        }
      });

      // =========================================================
      // 1B. FIREBASE CLOUD SYNC ENGINE (AUTH + FIRESTORE REALTIME)
      // =========================================================
      async function saveSubmissionToCloud(entry) {
        if (!entry || !entry.id) return;
        const payload = { ...entry, submittedTs: entry.submittedTs || Date.now() };
        pushResultToGoogleSheetWebhook(payload);
        sendProctorHeartbeat('submitted', payload.score10);
        if (mysqlApi.ready) {
          mysqlApi.post('/api/submissions', payload);
        }
        if (!cloud.ready || !cloud.db || !cloud.sdk) return;
        try {
          const payload = { ...entry, submittedTs: entry.submittedTs || Date.now() };
          await cloud.sdk.setDoc(cloud.sdk.doc(cloud.db, 'submissions', String(entry.id)), payload, { merge: true });
        } catch (e) {
          console.warn('Firestore submission sync skipped:', e && e.message ? e.message : e);
        }
      }

      async function initFirebaseCloud() {
        if (!cloud.enabled) return;
        try {
          const [appMod, authMod, fsMod] = await Promise.all([
            import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'),
            import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js'),
            import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js')
          ]);
          const mainApp = appMod.initializeApp(FIREBASE_CONFIG);
          const helperApp = appMod.initializeApp(FIREBASE_CONFIG, 'AdminHelper');
          cloud.auth = authMod.getAuth(mainApp);
          cloud.secondaryAuth = authMod.getAuth(helperApp);
          cloud.db = fsMod.getFirestore(mainApp);
          cloud.sdk = { ...authMod, ...fsMod };
          cloud.ready = true;

          // Real-time listener: Exams
          fsMod.onSnapshot(fsMod.collection(cloud.db, 'exams'), snap => {
            state.customExams = snap.docs.map(d => ({ id: d.id, ...d.data(), isCustom: true }))
              .sort((a, b) => (b.createdTs || 0) - (a.createdTs || 0));
            if (state.view !== 'exam') render();
          });

          // Real-time listener: Reference Materials
          fsMod.onSnapshot(fsMod.collection(cloud.db, 'materials'), snap => {
            state.materials = snap.docs.map(d => ({ id: d.id, ...d.data() }))
              .sort((a, b) => (b.createdTs || 0) - (a.createdTs || 0));
            safeSet(STORAGE_KEYS.MATERIALS, state.materials);
            if (state.view === 'dashboard' && state.filters.subType === 'tai-lieu') render();
          });

          // Real-time listener: General Forum
          fsMod.onSnapshot(fsMod.collection(cloud.db, 'forum_posts'), snap => {
            state.forumPosts = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            if (state.view === 'forum') render();
          });

          // Real-time listener: School-wide Announcement
          fsMod.onSnapshot(fsMod.doc(cloud.db, 'settings', 'announcement'), docSnap => {
            state.announcement = docSnap.exists() ? docSnap.data() : null;
            if (state.view === 'dashboard' || state.view === 'admin') render();
          });

          // Admin-only users collection listener + Teacher/Admin real-time student submissions listener
          let unsubAdminUsers = null;
          let unsubCloudSubmissions = null;

          // Auth state observer + Real-time Single-Device Session Guard
          authMod.onAuthStateChanged(cloud.auth, async fbUser => {
            if (cloud.unsubSession) { cloud.unsubSession(); cloud.unsubSession = null; }
            if (unsubAdminUsers) { unsubAdminUsers(); unsubAdminUsers = null; }
            if (unsubCloudSubmissions) { unsubCloudSubmissions(); unsubCloudSubmissions = null; }
            if (!fbUser) {
              clearSensitiveSessionData();
              updateHeaderUI();
              render();
              return;
            }
            const uRef = fsMod.doc(cloud.db, 'users', fbUser.uid);
            const uSnap = await fsMod.getDoc(uRef);
            let activeTok = '';
            if (uSnap.exists()) {
              const profile = { id: fbUser.uid, ...uSnap.data() };
              if (profile.active === false) {
                await authMod.signOut(cloud.auth);
                showToast('Tài khoản này đã bị Quản trị viên tạm khóa.', 'error');
                return;
              }
              if (cloud.claimingSessionToken) {
                activeTok = cloud.claimingSessionToken;
                cloud.claimingSessionToken = null;
                setCurrentDeviceSessionToken(activeTok);
                try {
                  await fsMod.setDoc(uRef, {
                    activeSessionId: activeTok,
                    activeDevice: getDeviceLabel(),
                    lastLoginAt: Date.now()
                  }, { merge: true });
                } catch (e) {}
              } else {
                const savedTok = getCurrentDeviceSessionToken();
                if (savedTok && profile.activeSessionId && profile.activeSessionId !== savedTok) {
                  await handleForceSignOutOtherDevice(profile.activeDevice);
                  return;
                }
                activeTok = savedTok || profile.activeSessionId || createFreshSessionToken();
                setCurrentDeviceSessionToken(activeTok);
                if (!profile.activeSessionId) {
                  try {
                    await fsMod.setDoc(uRef, {
                      activeSessionId: activeTok,
                      activeDevice: getDeviceLabel(),
                      lastLoginAt: Date.now()
                    }, { merge: true });
                  } catch (e) {}
                }
              }
              state.user = sanitizeSessionUser(profile);
              if (profile.role === 'admin') {
                unsubAdminUsers = fsMod.onSnapshot(fsMod.collection(cloud.db, 'users'), snap => {
                  state.accounts = snap.docs.map(d => sanitizeSessionUser({ id: d.id, ...d.data() }));
                  if (state.view === 'admin') render();
                });
              }
              if (profile.role === 'admin' || profile.role === 'teacher') {
                unsubCloudSubmissions = fsMod.onSnapshot(fsMod.collection(cloud.db, 'submissions'), snap => {
                  const cloudSubs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                  const byId = new Map();
                  (state.history || []).forEach(h => { if (h && h.id) byId.set(h.id, h); });
                  cloudSubs.forEach(c => { if (c && c.id) byId.set(c.id, c); });
                  state.history = Array.from(byId.values()).sort((a, b) => (b.submittedTs || 0) - (a.submittedTs || 0));
                  safeSet(STORAGE_KEYS.HISTORY, state.history.slice(0, 200));
                  if (state.view === 'admin' || state.view === 'teacher') render();
                });
              }
              if (profile.role === 'student' && profile.grade && state.filters.grade === 'all') {
                state.filters.grade = String(profile.grade);
              }
            }
            // Real-time listener on own user doc: kick immediately if another device logs in
            cloud.unsubSession = fsMod.onSnapshot(uRef, snap => {
              if (!snap.exists() || !state.user || state.user.id !== fbUser.uid) return;
              const data = snap.data();
              if (data.active === false) {
                authMod.signOut(cloud.auth);
                showToast('Tài khoản này đã bị Quản trị viên tạm khóa.', 'error');
                return;
              }
              const myTok = getCurrentDeviceSessionToken();
              if (data.activeSessionId && myTok && data.activeSessionId !== myTok) {
                handleForceSignOutOtherDevice(data.activeDevice);
              }
            });
            // Load personal cloud progress (mistakes, history, bookmarks)
            try {
              const pSnap = await fsMod.getDoc(fsMod.doc(cloud.db, 'users', fbUser.uid, 'private', 'progress'));
              if (pSnap.exists()) {
                const p = pSnap.data();
                state.mistakes = p.mistakes || [];
                state.history = p.history || [];
                state.bookmarks = p.bookmarks || [];
                state.topicStats = p.topicStats || {};
              }
            } catch (err) {}
            updateHeaderUI();
            render();
            if (state.user && pendingExamAfterLogin) {
              const queued = pendingExamAfterLogin;
              pendingExamAfterLogin = null;
              startExam(queued.exam, queued.mode);
            }
          });
        } catch (err) {
          cloud.ready = false;
          showToast('Không thể kết nối đám mây Firebase, đang chạy chế độ cục bộ.', 'warn');
        }
      }

      async function syncCloudPersonalProgress() {
        if (!cloud.ready || !state.user) return;
        try {
          await cloud.sdk.setDoc(cloud.sdk.doc(cloud.db, 'users', state.user.id, 'private', 'progress'), {
            mistakes: state.mistakes,
            history: state.history.slice(0, 50),
            bookmarks: state.bookmarks,
            topicStats: state.topicStats || {},
            updatedAt: Date.now()
          }, { merge: true });
        } catch (e) {}
      }

      async function syncCloudUserStats(acc) {
        if (!cloud.ready || !acc || !acc.id) return;
        try {
          await cloud.sdk.setDoc(cloud.sdk.doc(cloud.db, 'users', acc.id), {
            role: acc.role,
            active: acc.active !== false,
            xp: acc.xp || 0,
            streak: acc.streak || 0,
            lastStudyDay: acc.lastStudyDay || ''
          }, { merge: true });
        } catch (e) {}
      }

      async function syncCloudUserProfile(acc) {
        if (!cloud.ready || !acc || !acc.id) return;
        try {
          await cloud.sdk.setDoc(cloud.sdk.doc(cloud.db, 'users', acc.id), {
            name: acc.name || '',
            position: acc.position || '',
            avatar: acc.avatar || '',
            dob: acc.dob || '',
            gender: acc.gender || '',
            province: acc.province || '',
            phone: acc.phone || '',
            facebook: acc.facebook || '',
            school: acc.school || '',
            bio: acc.bio || ''
          }, { merge: true });
        } catch (e) {}
      }

      async function syncCloudExamSave(examObj) {
        if (!cloud.ready) return;
        try {
          await cloud.sdk.setDoc(cloud.sdk.doc(cloud.db, 'exams', examObj.id), { ...examObj, createdTs: Date.now() });
        } catch (e) { showToast('Lỗi lưu đề lên đám mây.', 'error'); }
      }

      async function syncCloudExamDelete(examId) {
        if (!cloud.ready) return;
        try {
          await cloud.sdk.deleteDoc(cloud.sdk.doc(cloud.db, 'exams', examId));
        } catch (e) { showToast('Lỗi xóa đề trên đám mây.', 'error'); }
      }

      async function syncCloudForumSave(postObj) {
        if (!cloud.ready) return;
        try {
          await cloud.sdk.setDoc(cloud.sdk.doc(cloud.db, 'forum_posts', postObj.id), postObj, { merge: true });
        } catch (e) {}
      }

      async function syncCloudForumDelete(postId) {
        if (!cloud.ready) return;
        try {
          await cloud.sdk.deleteDoc(cloud.sdk.doc(cloud.db, 'forum_posts', postId));
        } catch (e) {}
      }

      async function syncCloudAnnouncement(annObj) {
        if (!cloud.ready) return;
        try {
          if (annObj) await cloud.sdk.setDoc(cloud.sdk.doc(cloud.db, 'settings', 'announcement'), annObj);
          else await cloud.sdk.deleteDoc(cloud.sdk.doc(cloud.db, 'settings', 'announcement'));
        } catch (e) {}
      }

      const SUBJECTS = [
        { id: 'all', name: 'Tất cả môn học', short: 'Tất cả', code: 'ALL' },
        { id: 'toan', name: 'Toán học', short: 'Toán', code: 'TO' },
        { id: 'van', name: 'Ngữ văn', short: 'Ngữ văn', code: 'NV' },
        { id: 'anh', name: 'Tiếng Anh', short: 'Tiếng Anh', code: 'TA' },
        { id: 'ly', name: 'Vật lí', short: 'Vật lí', code: 'VL' },
        { id: 'hoa', name: 'Hóa học', short: 'Hóa học', code: 'HH' },
        { id: 'sinh', name: 'Sinh học', short: 'Sinh học', code: 'SH' },
        { id: 'su', name: 'Lịch sử', short: 'Lịch sử', code: 'LS' },
        { id: 'dia', name: 'Địa lí', short: 'Địa lí', code: 'DL' },
        { id: 'tin', name: 'Tin học', short: 'Tin học', code: 'TH' },
        { id: 'gdktpl', name: 'GDKT & Pháp luật', short: 'GDKT & PL', code: 'KT' },
        { id: 'congnghe', name: 'Công nghệ', short: 'Công nghệ', code: 'CN' },
        { id: 'vact-full', name: 'Đề tổng hợp V-ACT (120 câu)', short: 'Tổng hợp V-ACT', code: 'VA' },
        { id: 'vact-ngonngu', name: 'Sử dụng ngôn ngữ (Việt - Anh)', short: 'Ngôn ngữ (V-ACT)', code: 'NN' },
        { id: 'vact-khoahoc', name: 'Tư duy khoa học (V-ACT)', short: 'Tư duy KH', code: 'KH' }
      ];

      const TERM_SUBJECT_IDS = {
        gk1: ['toan', 'van', 'anh', 'ly', 'hoa', 'sinh', 'su', 'dia', 'tin', 'gdktpl', 'congnghe'],
        ck1: ['toan', 'van', 'anh', 'ly', 'hoa', 'sinh', 'su', 'dia', 'tin', 'gdktpl', 'congnghe'],
        gk2: ['toan', 'van', 'anh', 'ly', 'hoa', 'sinh', 'su', 'dia', 'tin', 'gdktpl', 'congnghe'],
        ck2: ['toan', 'van', 'anh', 'ly', 'hoa', 'sinh', 'su', 'dia', 'tin', 'gdktpl', 'congnghe'],
        thpt: ['toan', 'van', 'anh', 'ly', 'hoa', 'sinh', 'su', 'dia', 'tin', 'gdktpl', 'congnghe'],
        vsat: ['toan', 'van', 'anh', 'ly', 'hoa', 'sinh', 'su', 'dia'],
        hsca: ['toan', 'van', 'anh', 'ly', 'hoa', 'sinh'],
        vact: ['vact-full', 'vact-ngonngu', 'toan', 'vact-khoahoc'],
        spt: ['toan', 'van', 'anh', 'ly', 'hoa', 'sinh', 'su', 'dia', 'tin', 'gdktpl', 'congnghe']
      };

      function getSubjectsForTerm(term, grade, includeAll = true) {
        let allowedIds;
        if (term && TERM_SUBJECT_IDS[term]) {
          allowedIds = TERM_SUBJECT_IDS[term];
        } else if (grade === 'rieng') {
          allowedIds = ['toan', 'van', 'anh', 'ly', 'hoa', 'sinh', 'su', 'dia', 'tin', 'gdktpl', 'congnghe', 'vact-full', 'vact-ngonngu', 'vact-khoahoc'];
        } else {
          allowedIds = ['toan', 'van', 'anh', 'ly', 'hoa', 'sinh', 'su', 'dia', 'tin', 'gdktpl', 'congnghe'];
        }
        const list = SUBJECTS.filter(s => allowedIds.includes(s.id));
        return includeAll ? [SUBJECTS[0], ...list] : list;
      }

      const SUB_CATS = {
        gk1: [
          { id: 'all', label: 'Tất cả Giữa HK1' },
          { id: 'chinh-thuc', label: 'Đề kiểm tra Giữa HK1' },
          { id: 'on-tap', label: 'Đề ôn tập Giữa HK1' }
        ],
        ck1: [
          { id: 'all', label: 'Tất cả Cuối HK1' },
          { id: 'chinh-thuc', label: 'Đề kiểm tra Cuối HK1' },
          { id: 'on-tap', label: 'Đề ôn tập Cuối HK1' }
        ],
        gk2: [
          { id: 'all', label: 'Tất cả Giữa HK2' },
          { id: 'chinh-thuc', label: 'Đề kiểm tra Giữa HK2' },
          { id: 'on-tap', label: 'Đề ôn tập Giữa HK2' }
        ],
        ck2: [
          { id: 'all', label: 'Tất cả Cuối HK2' },
          { id: 'chinh-thuc', label: 'Đề kiểm tra Cuối HK2' },
          { id: 'on-tap', label: 'Đề ôn tập Cuối HK2' }
        ],
        thpt: [
          { id: 'all', label: 'Tất cả Tốt nghiệp THPT' },
          { id: 'minh-hoa', label: 'Đề Minh họa & Bộ GD&ĐT' },
          { id: 'truong-so', label: 'Đề Trường & Sở GD' },
          { id: 'live', label: 'Thi thử trực tuyến' },
          { id: 'chuyen-de', label: 'Ôn theo chuyên đề' },
          { id: 'tai-lieu', label: 'Tài liệu tham khảo' }
        ],
        vsat: [
          { id: 'all', label: 'Tất cả V-SAT' },
          { id: 'minh-hoa', label: 'Đề Minh họa V-SAT' },
          { id: 'luyen-de', label: 'Luyện đề V-SAT' },
          { id: 'live', label: 'Thi thử trực tuyến' },
          { id: 'tai-lieu', label: 'Tài liệu tham khảo' }
        ],
        hsca: [
          { id: 'all', label: 'Tất cả H-SCA' },
          { id: 'minh-hoa', label: 'Đề Minh họa H-SCA' },
          { id: 'luyen-de', label: 'Luyện đề H-SCA' },
          { id: 'live', label: 'Thi thử trực tuyến' },
          { id: 'tai-lieu', label: 'Tài liệu tham khảo' }
        ],
        vact: [
          { id: 'all', label: 'Tất cả V-ACT' },
          { id: 'minh-hoa', label: 'Đề Minh họa V-ACT' },
          { id: 'luyen-de', label: 'Luyện đề V-ACT' },
          { id: 'live', label: 'Thi thử trực tuyến' },
          { id: 'tai-lieu', label: 'Tài liệu tham khảo' }
        ],
        spt: [
          { id: 'all', label: 'Tất cả SPT' },
          { id: 'minh-hoa', label: 'Đề Minh họa SPT' },
          { id: 'luyen-de', label: 'Luyện đề SPT' },
          { id: 'live', label: 'Thi thử trực tuyến' },
          { id: 'tai-lieu', label: 'Tài liệu tham khảo' }
        ]
      };

      const EXAM_BLUEPRINTS = {
        thpt: {
          name: 'Tốt nghiệp THPT',
          scaleMax: 10,
          scaleLabel: 'Thang 10 điểm',
          decimals: 1,
          defaultDuration: 50,
          allowedTypes: ['mcq', 'tf', 'short', 'essay'],
          points: { mcq: 0.25, tf: 1.0, short: 0.5, essay: 4.0 },
          tfScale: { 4: 1.0, 3: 0.5, 2: 0.25, 1: 0.1, 0: 0 },
          ruleText: 'Thang 10,0đ · TN 4 chọn: 0,25đ · Đúng/Sai 4 ý: 0,1/0,25/0,5/1,0đ · Trả lời ngắn: Toán 0,5đ (môn khác 0,25đ).'
        },
        vsat: {
          name: 'V-SAT (Đầu vào Đại học)',
          scaleMax: 150,
          scaleLabel: 'Thang 150 điểm / môn',
          decimals: 1,
          defaultDuration: 90,
          allowedTypes: ['tf', 'mcq', 'match', 'short', 'essay'],
          points: { tf: 6, mcq: 6, match: 6, short: 6, essay: 30 },
          tfScale: { 4: 6, 3: 3, 2: 2, 1: 1, 0: 0 },
          matchPerPair: 1.5,
          ruleText: 'Thang 150đ/môn · Đúng/Sai 4 ý: 1/2/3/6đ · TN 4 chọn: 6đ · Ghép hợp 4 cặp: 1,5đ/cặp (tối đa 6đ) · Trả lời ngắn: 6đ · Viết luận Văn: 30đ.'
        },
        hsca: {
          name: 'H-SCA (ĐGNL ĐH Sư phạm TP.HCM)',
          scaleMax: 10,
          scaleLabel: 'Thang 10 điểm / môn',
          decimals: 1,
          defaultDuration: 90,
          allowedTypes: ['mcq', 'multi', 'short', 'essay'],
          points: { mcq: 0.25, multi: 0.25, short: 0.25, essay: 4.0 },
          tfScale: { 4: 1.0, 3: 0.5, 2: 0.25, 1: 0.1, 0: 0 },
          ruleText: 'Thang 10,0đ (90 phút · 40 câu) · TN 1 đáp án: 0,25đ · TN nhiều đáp án đúng (≥2 ý): 0,25đ · Điền đáp số: 0,25đ.'
        },
        vact: {
          name: 'V-ACT (ĐGNL ĐHQG-HCM)',
          scaleMax: 1200,
          scaleLabel: 'Thang 1.200 điểm',
          decimals: 0,
          defaultDuration: 150,
          allowedTypes: ['mcq'],
          points: { mcq: 10 },
          tfScale: { 4: 10, 3: 5, 2: 2.5, 1: 1, 0: 0 },
          ruleText: 'Thang 1.200đ (150 phút · 120 câu TN 4 chọn: 60 Ngôn ngữ + 30 Toán + 30 Tư duy khoa học · 10đ/câu).'
        },
        spt: {
          name: 'SPT (ĐGNL ĐH Sư phạm Hà Nội)',
          scaleMax: 10,
          scaleLabel: 'Thang 10 điểm / môn',
          decimals: 1,
          defaultDuration: 90,
          allowedTypes: ['mcq', 'tf', 'short', 'essay'],
          points: { mcq: 0.25, tf: 1.0, short: 0.5, essay: 3.0 },
          tfScale: { 4: 1.0, 3: 0.5, 2: 0.25, 1: 0.1, 0: 0 },
          ruleText: 'Thang 10,0đ · Kết hợp Trắc nghiệm ~70% (TN 0,25đ · Đúng/Sai 0,1–1,0đ · Trả lời ngắn 0,5đ) & Tự luận ~30% (3,0đ).'
        }
      };

      function getExamBlueprint(term, subject = 'toan') {
        const base = EXAM_BLUEPRINTS[term] || EXAM_BLUEPRINTS.thpt;
        const isSchoolTerm = ['gk1', 'ck1', 'gk2', 'ck2'].includes(term);

        // Ngữ văn: cấu trúc đặc thù theo từng kỳ thi
        if (subject === 'van') {
          if (term === 'thpt' || isSchoolTerm) {
            return {
              ...base,
              name: (term === 'thpt' ? 'Tốt nghiệp THPT' : 'Kiểm tra học kì') + ' — Ngữ văn (100% Tự luận)',
              defaultDuration: term === 'thpt' ? 120 : 90,
              allowedTypes: ['essay'],
              points: { essay: 4.0 },
              ruleText: 'Ngữ văn (120 phút · 100% Tự luận · Thang 10đ): Phần I Đọc hiểu (4,0đ) + Phần II Làm văn (6,0đ: NLXH 2,0đ + NLVH 4,0đ). Giáo viên chấm trực tiếp.'
            };
          }
          if (term === 'vsat') {
            return {
              ...base,
              name: 'V-SAT — Ngữ văn (TN 120đ + Viết luận 30đ)',
              defaultDuration: 90,
              allowedTypes: ['tf', 'mcq', 'match', 'short', 'essay'],
              points: { tf: 6, mcq: 6, match: 6, short: 6, essay: 30 },
              ruleText: 'V-SAT Ngữ văn (90 phút · Thang 150đ): Trắc nghiệm (Đúng/Sai, 4 chọn, Ghép hợp, Trả lời ngắn = 120đ) + Bài viết luận trên máy (30đ, GV chấm).'
            };
          }
          if (term === 'hsca') {
            return {
              ...base,
              name: 'H-SCA — Ngữ văn (Đọc hiểu TN + Viết luận)',
              defaultDuration: 90,
              allowedTypes: ['mcq', 'multi', 'essay'],
              points: { mcq: 0.2, multi: 0.2, essay: 6.0 },
              ruleText: 'H-SCA Ngữ văn (90 phút · Thang 10đ): 20 câu TN đọc hiểu (4,0đ) + 1 bài viết Nghị luận xã hội (6,0đ, GV chấm).'
            };
          }
          if (term === 'spt') {
            return {
              ...base,
              name: 'SPT — Ngữ văn (30% TN + 70% Tự luận)',
              defaultDuration: 90,
              allowedTypes: ['mcq', 'essay'],
              points: { mcq: 0.25, essay: 7.0 },
              ruleText: 'SPT Ngữ văn (90 phút · Thang 10đ): Trắc nghiệm đọc hiểu (~30% = 3,0đ) + Tự luận viết bài (~70% = 7,0đ, GV chấm).'
            };
          }
        }

        // Tiếng Anh: cấu trúc đặc thù theo từng kỳ thi
        if (subject === 'anh') {
          if (term === 'thpt') {
            return {
              ...base,
              name: 'Tốt nghiệp THPT — Tiếng Anh (100% Trắc nghiệm)',
              defaultDuration: 50,
              allowedTypes: ['mcq'],
              points: { mcq: 0.25 },
              ruleText: 'Tiếng Anh THPT (50 phút · 40 câu Trắc nghiệm 4 lựa chọn · 0,25đ/câu = 10,0đ): Đọc điền, Sắp xếp hội thoại/thư, Đọc hiểu (không có Đúng/Sai & Trả lời ngắn).'
            };
          }
          if (isSchoolTerm) {
            return {
              ...base,
              name: 'Kiểm tra học kì — Tiếng Anh (TN + Viết)',
              defaultDuration: 45,
              allowedTypes: ['mcq', 'short', 'essay'],
              points: { mcq: 0.25, short: 0.25, essay: 2.0 },
              ruleText: 'Tiếng Anh học kì (45–60 phút · Thang 10đ): Trắc nghiệm 4 lựa chọn + Điền từ / Viết lại câu / Viết đoạn văn (GV chấm phần Tự luận).'
            };
          }
          if (term === 'vsat') {
            return {
              ...base,
              name: 'V-SAT — Tiếng Anh (60 phút · Thang 150đ)',
              defaultDuration: 60,
              allowedTypes: ['tf', 'mcq', 'match', 'short'],
              points: { tf: 6, mcq: 6, match: 6, short: 6 },
              ruleText: 'V-SAT Tiếng Anh (60 phút · Thang 150đ): Đúng/Sai (1/2/3/6đ) · TN 4 chọn (6đ) · Ghép hợp 4 cặp (1,5đ/cặp) · Điền từ ngắn (6đ).'
            };
          }
          if (term === 'hsca') {
            return {
              ...base,
              name: 'H-SCA — Tiếng Anh (Đọc/Nghe TN + Viết)',
              defaultDuration: 90,
              allowedTypes: ['mcq', 'short', 'essay'],
              points: { mcq: 0.25, short: 0.25, essay: 2.5 },
              ruleText: 'H-SCA Tiếng Anh (Đánh giá 4 kỹ năng bậc 3–5 · Thang 10đ): Trắc nghiệm Đọc/Nghe + Điền từ + Bài viết học thuật (GV chấm).'
            };
          }
          if (term === 'spt') {
            return {
              ...base,
              name: 'SPT — Tiếng Anh (TN 4 chọn + Viết ngắn/Luận)',
              defaultDuration: 60,
              allowedTypes: ['mcq', 'short', 'essay'],
              points: { mcq: 0.25, short: 0.5, essay: 2.0 },
              ruleText: 'SPT Tiếng Anh (60 phút · Thang 10đ): Trắc nghiệm 4 lựa chọn (~80%) + Viết lại câu / Viết đoạn văn (~20%, GV chấm).'
            };
          }
        }

        // Lịch sử, GDKT&PL, Tin học, Công nghệ (THPT chỉ có 2 phần: 24 TN + 4 Đúng/Sai, không có Trả lời ngắn)
        if (['su', 'gdktpl', 'tin', 'congnghe'].includes(subject) && (term === 'thpt' || isSchoolTerm)) {
          return {
            ...base,
            name: (term === 'thpt' ? 'Tốt nghiệp THPT' : 'Kiểm tra học kì') + ` — ${subjectName(subject)} (2 phần)`,
            defaultDuration: 50,
            allowedTypes: isSchoolTerm ? ['mcq', 'tf', 'essay'] : ['mcq', 'tf'],
            points: { mcq: 0.25, tf: 1.0, essay: 3.0 },
            ruleText: `${subjectName(subject)} THPT (50 phút · Thang 10đ · 2 phần): Phần I 24 câu TN (0,25đ = 6,0đ) + Phần II 4 câu Đúng/Sai (1,0đ/câu = 4,0đ, không có Trả lời ngắn).`
          };
        }

        // Vật lí, Hóa học, Sinh học, Địa lí (THPT: 18 TN 0,25đ + 4 Đúng/Sai 1,0đ + 6 Trả lời ngắn 0,25đ)
        if (['ly', 'hoa', 'sinh', 'dia'].includes(subject) && (term === 'thpt' || isSchoolTerm)) {
          return {
            ...base,
            name: (term === 'thpt' ? 'Tốt nghiệp THPT' : 'Kiểm tra học kì') + ` — ${subjectName(subject)} (3 phần)`,
            defaultDuration: 50,
            allowedTypes: isSchoolTerm ? ['mcq', 'tf', 'short', 'essay'] : ['mcq', 'tf', 'short'],
            points: { mcq: 0.25, tf: 1.0, short: 0.25, essay: 2.0 },
            ruleText: `${subjectName(subject)} THPT (50 phút · Thang 10đ · 3 phần): 18 câu TN (0,25đ) + 4 câu Đúng/Sai (0,1–1,0đ) + 6 câu Trả lời ngắn (0,25đ/câu).`
          };
        }

        // Toán học (THPT: 90 phút, 12 TN 0,25đ + 4 Đúng/Sai 1,0đ + 6 Trả lời ngắn 0,5đ)
        if (subject === 'toan' && (term === 'thpt' || isSchoolTerm)) {
          return {
            ...base,
            name: (term === 'thpt' ? 'Tốt nghiệp THPT' : 'Kiểm tra học kì') + ' — Toán học (3 phần)',
            defaultDuration: term === 'thpt' ? 90 : 60,
            allowedTypes: isSchoolTerm ? ['mcq', 'tf', 'short', 'essay'] : ['mcq', 'tf', 'short'],
            points: { mcq: 0.25, tf: 1.0, short: 0.5, essay: 2.0 },
            ruleText: 'Toán học THPT (90 phút · Thang 10đ · 3 phần): 12 câu TN (0,25đ) + 4 câu Đúng/Sai (0,1–1,0đ) + 6 câu Trả lời ngắn (0,5đ/câu).'
          };
        }

        return base;
      }

      function getQuestionDefaultPoints(term, subject, type) {
        const bp = getExamBlueprint(term, subject);
        return (bp.points && bp.points[type] !== undefined) ? bp.points[type] : 0.25;
      }

      function getDefaultExamDuration(term, subject) {
        if (term === 'vact') return 150;
        if (term === 'hsca') return 90;
        if (term === 'vsat') return (subject === 'toan' || subject === 'van') ? 90 : 60;
        if (term === 'spt') return (subject === 'toan' || subject === 'van') ? 90 : 60;
        if (term === 'thpt') return subject === 'van' ? 120 : (subject === 'toan' ? 90 : 50);
        return 45;
      }

      function getTermsForGrade(grade) {
        if (grade === 'rieng') {
          return [
            { id: 'vsat', label: 'V-SAT' },
            { id: 'hsca', label: 'H-SCA' },
            { id: 'vact', label: 'V-ACT' },
            { id: 'spt', label: 'SPT' }
          ];
        }
        const base = [
          { id: 'gk1', label: 'Giữa học kì 1' },
          { id: 'ck1', label: 'Cuối học kì 1' },
          { id: 'gk2', label: 'Giữa học kì 2' },
          { id: 'ck2', label: 'Cuối học kì 2' }
        ];
        if (grade === '12') {
          base.push({ id: 'thpt', label: 'Thi Tốt nghiệp THPT' });
        }
        return base;
      }

      // =========================================================
      // 2. APPLICATION STATE
      // =========================================================

      const DEFAULT_CLASSES = [
        { id: 'cls-12a1', name: '12A1', grade: '12', homeroom: 'Trần Văn Phúc', schoolYear: '2026–2027' },
        { id: 'cls-12a2', name: '12A2', grade: '12', homeroom: 'Kiên Nhiên', schoolYear: '2026–2027' },
        { id: 'cls-12a3', name: '12A3', grade: '12', homeroom: 'Dương Hoài Phúc', schoolYear: '2026–2027' }
      ];
      const DEFAULT_EXAM_ROOMS = [
        {
          id: 'room-da12a1',
          code: 'DA12A1',
          title: 'Kiểm tra thử Tốt nghiệp THPT Tin học 12 – Lớp 12A1',
          examId: 'tin12-thpt-so-nam-dinh',
          className: 'ALL',
          maxAttempts: 0,
          startAt: '',
          endAt: '',
          active: true,
          createdBy: 'Phạm Lê Trường Khánh',
          createdAt: '2026-12-01'
        }
      ];

      const state = {
        classes: safeGet(STORAGE_KEYS.CLASSES, DEFAULT_CLASSES),
        examRooms: safeGet(STORAGE_KEYS.ROOMS, DEFAULT_EXAM_ROOMS),
        meetingLink: safeGet(STORAGE_KEYS.MEETING_LINK, ''),
        sheetWebhookUrl: safeGet(STORAGE_KEYS.SHEET_WEBHOOK_URL, ''),
        schoolOpsTab: 'rooms',
        analyticsClassFilter: 'ALL',
        view: 'dashboard',
        accounts: safeGet(STORAGE_KEYS.ACCOUNTS, SEED_ACCOUNTS),
        user: safeGet(STORAGE_KEYS.USER, null),
        customExams: safeGet(STORAGE_KEYS.CUSTOM_EXAMS, []),
        materials: safeGet(STORAGE_KEYS.MATERIALS, []),
        showAddMaterialForm: false,
        materialCategory: 'all',
        savedMaterials: safeGet('dkschool_saved_materials_v1', []),
        mistakes: safeGet(STORAGE_KEYS.MISTAKES, []),
        history: safeGet(STORAGE_KEYS.HISTORY, []),
        bookmarks: safeGet(STORAGE_KEYS.BOOKMARKS, []),
        topicStats: safeGet(STORAGE_KEYS.TOPIC_STATS, {}),
        examScratchpad: '',
        forumPosts: safeGet(STORAGE_KEYS.FORUM, []),
        forumFilter: { tag: 'all', subject: 'all', sort: 'newest', search: '' },
        forumDraftFile: null,
        forumBookmarks: safeGet('dkschool_forum_bookmarks_v1', []),
        forumDraftImage: '',
        mistakeFilter: { subject: 'all', hideSol: false },
        myResultsFilter: 'all',
        announcement: safeGet(STORAGE_KEYS.ANNOUNCEMENT, null),
        announcementDismissed: false,
        infoTab: 'thpt',
        adminSearch: '',
        adminRoleFilter: 'all',
        scoreFilter: { search: '', examId: 'all', mode: 'all' },
        filters: {
          grade: '12', // '12' | 'rieng'
          subject: 'all',
          term: 'thpt',
          subType: 'all',
          search: '',
          onlySaved: false
        },
        examSession: null,
        lastResult: null,
        teacherDraft: safeGet(STORAGE_KEYS.TEACHER_DRAFT, {
          title: '',
          subject: 'toan',
          grade: '12',
          term: 'thpt',
          subType: 'truong-so',
          duration: 50,
          questions: [],
          editingIdx: null,
          currentQImage: '',
          currentQType: 'mcq'
        }),
        examFontSize: 16,
        authMode: 'login'
      };

      let timerInterval = null;
      let countdownInterval = null;
      let confirmCallback = null;

      const DEFAULT_MATERIALS = [
        {
          id: 'mat-thpt-cautruc-2025',
          term: 'thpt',
          subject: 'all',
          category: 'Tài liệu chính thức',
          title: 'Cấu trúc định dạng đề thi Tốt nghiệp THPT từ năm 2025 (Bộ GD&ĐT)',
          description: 'Quy định chi tiết số lượng câu hỏi, thời gian làm bài và 3 dạng thức câu hỏi (Trắc nghiệm nhiều lựa chọn, Đúng/Sai, Trả lời ngắn) cho tất cả các môn thi.',
          url: 'https://xaydungchinhsach.chinhphu.vn/cau-truc-de-thi-tot-nghiep-thpt-tu-nam-2025-119240308200554932.htm',
          author: 'Cổng TTĐT Chính phủ · Bộ GD&ĐT',
          createdAt: 'Chính thức 2025+',
          isOfficial: true,
          sections: [
            {
              heading: '1. Thời gian làm bài các môn thi',
              items: [
                'Ngữ văn (Tự luận): 120 phút — gồm 2 phần Đọc hiểu (4,0 điểm) và Viết (6,0 điểm).',
                'Toán (Trắc nghiệm): 90 phút — gồm 3 phần (12 câu nhiều lựa chọn, 4 câu Đúng/Sai, 6 câu Trả lời ngắn).',
                'Các môn trắc nghiệm khác (Ngoại ngữ, Lý, Hóa, Sinh, Sử, Địa, GDKT&PL, Tin học, Công nghệ): 50 phút.'
              ]
            },
            {
              heading: '2. Ba dạng thức câu hỏi trắc nghiệm & Cách tính điểm chuẩn',
              items: [
                'Phần I — Trắc nghiệm nhiều phương án lựa chọn: Mỗi câu chọn 1 đáp án đúng, đạt 0,25 điểm/câu.',
                'Phần II — Trắc nghiệm Đúng/Sai (4 ý a, b, c, d mỗi câu): Đúng 1 ý được 0,10đ; đúng 2 ý được 0,25đ; đúng 3 ý được 0,50đ; đúng cả 4 ý được 1,00đ.',
                'Phần III — Trắc nghiệm Trả lời ngắn (Toán, Lý, Hóa, Sinh, Địa): Toán 0,50 điểm/câu; các môn còn lại 0,25 điểm/câu.'
              ]
            },
            {
              heading: '3. Phân bổ cấu trúc theo nhóm môn (tổng 10,0 điểm)',
              items: [
                'Toán: 12 MCQ (3,0đ) + 4 Đúng/Sai (4,0đ) + 6 Trả lời ngắn (3,0đ).',
                'Vật lý, Hóa học, Sinh học, Địa lý: 18 MCQ (4,5đ) + 4 Đúng/Sai (4,0đ) + 6 Trả lời ngắn (1,5đ).',
                'Lịch sử, GDKT&PL, Tin học, Công nghệ: 24 MCQ (6,0đ) + 4 Đúng/Sai (4,0đ).',
                'Ngoại ngữ (Tiếng Anh): 40 câu trắc nghiệm nhiều phương án lựa chọn (0,25đ/câu).'
              ]
            }
          ]
        },
        {
          id: 'mat-thpt-quyche-24',
          term: 'thpt',
          subject: 'all',
          category: 'Tài liệu chính thức',
          title: 'Toàn văn Thông tư 24/2024/TT-BGDĐT — Quy chế thi Tốt nghiệp THPT',
          description: 'Văn bản quy chế thi chính thức áp dụng từ 2025: cách tính điểm xét tốt nghiệp (50% điểm thi + 50% học bạ), vật dụng được mang vào phòng thi và quy định miễn thi Ngoại ngữ.',
          url: 'https://xaydungchinhsach.chinhphu.vn/toan-van-thong-tu-24-2024-tt-bgddt-ban-hanh-quy-che-thi-tot-nghiep-thpt-119250109172801928.htm',
          author: 'Bộ Giáo dục và Đào tạo',
          createdAt: 'Thông tư 24/2024',
          isOfficial: true,
          sections: [
            {
              heading: '1. Số môn thi bắt buộc và tự chọn',
              items: [
                'Thí sinh thi 4 môn gồm 2 môn bắt buộc (Ngữ văn, Toán) và 2 môn tự chọn trong các môn đã học ở lớp 12 (Ngoại ngữ, Lịch sử, Vật lý, Hóa học, Sinh học, Địa lý, GDKT&PL, Tin học, Công nghệ).'
              ]
            },
            {
              heading: '2. Công thức tính Điểm xét tốt nghiệp (ĐXTN)',
              items: [
                'Tỉ trọng 50% điểm thi 4 môn + 50% điểm trung bình các năm học THPT theo hệ số: ĐTB = (Lớp 10 × 1 + Lớp 11 × 2 + Lớp 12 × 3) / 6.',
                'Điều kiện đỗ tốt nghiệp: ĐXTN ≥ 5,00 điểm, không có môn thi nào bị điểm liệt (≤ 1,00 điểm) và không bị hủy kết quả thi.'
              ]
            },
            {
              heading: '3. Lưu ý quan trọng về chứng chỉ Ngoại ngữ & phòng thi',
              items: [
                'Chứng chỉ Ngoại ngữ hợp lệ (như IELTS ≥ 4.0) được dùng để miễn thi môn Ngoại ngữ trong xét công nhận tốt nghiệp (không quy đổi thành 10 điểm trong công thức ĐXTN).',
                'Không mang Atlat Địa lý vào phòng thi; chỉ mang bút viết, thước kẻ, bút chì, tẩy, êke, compa, máy tính cầm tay không có chức năng soạn thảo văn bản và không có thẻ nhớ.'
              ]
            }
          ]
        },
        {
          id: 'mat-vsat-tinhdiem',
          term: 'vsat',
          subject: 'all',
          category: 'Tài liệu chính thức',
          title: 'Hướng dẫn cấu trúc đề & cách tính điểm V-SAT (Thang 150 điểm/môn)',
          description: 'Chi tiết 4 dạng câu hỏi V-SAT (Đúng/Sai, Trắc nghiệm, Ghép hợp, Trả lời ngắn/Tự luận Ngữ văn) và bảng quy đổi điểm từng phần cho các môn Toán, Lý, Hóa, Sinh, Sử, Địa, Anh, Văn.',
          url: 'https://www.v-sat.edu.vn/ky-thi-v-sat/cach-tinh-diem-vsat-diem-tho-diem-nang-luc',
          author: 'Cổng thông tin V-SAT',
          createdAt: 'Chính thức 2026',
          isOfficial: true,
          sections: [
            {
              heading: '1. Cấu trúc chung bài thi V-SAT trên máy tính',
              items: [
                'Thang điểm tối đa: 150 điểm / môn thi độc lập (Toán, Ngữ văn 90 phút; Lý, Hóa, Sinh, Sử, Địa, Tiếng Anh 60 phút).',
                'Nội dung kiến thức chủ yếu thuộc chương trình lớp 12 (~90%) kết hợp lớp 10–11 (~10%).'
              ]
            },
            {
              heading: '2. Bốn dạng câu hỏi & Cách tính điểm từng phần',
              items: [
                'Câu hỏi Đúng/Sai (4 ý): Đúng 1 ý được 1đ; đúng 2 ý được 2đ; đúng 3 ý được 3đ; đúng cả 4 ý được 6đ.',
                'Câu hỏi Trắc nghiệm khách quan 4 lựa chọn: 6 điểm / câu đúng.',
                'Câu hỏi Ghép hợp (Nối 4 cặp Cột I – Cột II): 1,5 điểm / mỗi cặp nối đúng (tối đa 6 điểm/câu).',
                'Câu hỏi Trả lời ngắn: 6 điểm / câu đúng. Riêng môn Ngữ văn có thêm phần Tự luận viết bài nghị luận (30 điểm).'
              ]
            }
          ]
        },
        {
          id: 'mat-hsca-toan',
          term: 'hsca',
          subject: 'toan',
          category: 'Tài liệu chính thức',
          title: 'Cấu trúc đề thi ĐGNL Chuyên biệt H-SCA (ĐH Sư phạm TP.HCM)',
          description: 'Hướng dẫn cấu trúc bài thi H-SCA 90 phút gồm 40 câu (Trắc nghiệm 1 đáp án, Nhiều đáp án đúng, Khai thác dữ liệu, Trả lời ngắn) và cổng đăng ký dự thi HCMUE.',
          url: 'https://hsca.edu.vn/tin-tuc/cau-truc-de-thi-dgnl-chuyen-biet-dai-hoc-su-pham-tp-hcm-h-sca-mon-toan',
          author: 'ĐH Sư phạm TP.HCM (HCMUE)',
          createdAt: 'Chính thức 2026',
          isOfficial: true,
          sections: [
            {
              heading: '1. Tổng quan bài thi H-SCA',
              items: [
                'Hình thức: Thi trực tiếp trên máy tính theo từng môn độc lập (Toán, Vật lý, Hóa học, Sinh học, Ngữ văn, Tiếng Anh).',
                'Thời gian làm bài: 90 phút (riêng Tiếng Anh theo định dạng đánh giá năng lực 4 kỹ năng của HCMUE).'
              ]
            },
            {
              heading: '2. Phân bổ 40 câu hỏi môn Toán / KHTN',
              items: [
                'Phần 1 — Trắc nghiệm 1 đáp án đúng: 20 câu.',
                'Phần 2 — Trắc nghiệm nhiều đáp án đúng: 5 câu (chọn đủ các phương án đúng).',
                'Phần 3 — Câu hỏi khai thác dữ liệu / ngữ liệu tổng hợp: 5 câu.',
                'Phần 4 — Câu hỏi trả lời ngắn (điền đáp số): 10 câu.'
              ]
            }
          ]
        },
        {
          id: 'mat-vact-vnuhcm',
          term: 'vact',
          subject: 'vact-full',
          category: 'Tài liệu chính thức',
          title: 'Cổng thông tin & Đề mẫu Đánh giá Năng lực V-ACT (ĐHQG TP.HCM)',
          description: 'Tổng hợp cấu trúc bài thi V-ACT 120 câu trắc nghiệm (150 phút, thang 1.200 điểm) gồm Sử dụng ngôn ngữ, Toán học và Tư duy khoa học.',
          url: 'https://thinangluc.vnuhcm.edu.vn',
          author: 'ĐHQG TP.HCM',
          createdAt: 'Chính thức 2026',
          isOfficial: true,
          sections: [
            {
              heading: '1. Cấu trúc tổng thể bài thi V-ACT (120 câu · 150 phút · 1.200 điểm)',
              items: [
                'Phần 1 — Sử dụng ngôn ngữ (60 câu): 30 câu Tiếng Việt + 30 câu Tiếng Anh.',
                'Phần 2 — Toán học (30 câu): Đánh giá năng lực tính toán, tư duy định lượng và giải quyết vấn đề.',
                'Phần 3 — Tư duy khoa học (30 câu): Logic, phân tích số liệu (12 câu) và Suy luận khoa học gắn thực tiễn Lý – Hóa – Sinh – Sử – Địa – GDKT&PL (18 câu).'
              ]
            },
            {
              heading: '2. Chiến lược làm bài hiệu quả',
              items: [
                'Phân bổ tốc độ trung bình khoảng 1,25 phút/câu; làm chắc Phần Ngôn ngữ trước để giữ quỹ thời gian cho các bài đọc phân tích số liệu.',
                'Chấm điểm theo lý thuyết ứng đáp câu hỏi (IRT), trọng số từng câu phụ thuộc vào độ khó thực tế của câu hỏi.'
              ]
            }
          ]
        },
        {
          id: 'mat-spt-hnue',
          term: 'spt',
          subject: 'all',
          category: 'Tài liệu chính thức',
          title: 'Thông báo & Hướng dẫn ôn thi ĐGNL SPT (ĐH Sư phạm Hà Nội)',
          description: 'Thông tin chính thức về các môn thi độc lập SPT (Toán, Văn, Anh, Lý, Hóa, Sinh, Sử, Địa, Tin, GDKT&PL, Công nghệ) và tài liệu tham khảo của HNUE.',
          url: 'https://hnue.edu.vn/tin-tuc/11099/thong-bao-ky-thi-doc-lap-dgnl-spt-cua-truong-dai-hoc-su-pham-ha-noi-nam-2026.html',
          author: 'ĐH Sư phạm Hà Nội (HNUE)',
          createdAt: 'Chính thức 2026',
          isOfficial: true,
          sections: [
            {
              heading: '1. Các môn thi độc lập của kì thi SPT',
              items: [
                'Thí sinh đăng ký linh hoạt các môn thi theo tổ hợp xét tuyển: Toán, Ngữ văn, Tiếng Anh, Vật lý, Hóa học, Sinh học, Lịch sử, Địa lý, Tin học, GDKT&PL, Công nghệ.'
              ]
            },
            {
              heading: '2. Định dạng đề thi kết hợp Trắc nghiệm & Tự luận',
              items: [
                'Môn Toán & Ngữ văn: 90 phút; các môn còn lại: 60 phút.',
                'Đề thi đánh giá năng lực vận dụng kiến thức THPT theo chương trình GDPT 2018, kết hợp câu hỏi trắc nghiệm khách quan và câu hỏi tự luận ngắn.'
              ]
            }
          ]
        }
      ];

      function getAllMaterials() {
        return [...(state.materials || []), ...DEFAULT_MATERIALS];
      }

      function renderCodeTableHtml(q) {
        if (!q || !q.codeTable) return '';
        const ct = q.codeTable;
        const lTitle = ct.leftTitle || 'Python';
        const rTitle = ct.rightTitle || 'C++';
        const badgeFor = (t, fallback) => {
          const low = String(t || '').toLowerCase();
          if (low.includes('css')) return 'CSS';
          if (low.includes('html')) return 'HTML';
          if (low.includes('c++')) return 'C++';
          if (low.includes('python')) return 'Python';
          return fallback;
        };
        const lBadge = badgeFor(lTitle, 'Python');
        const rBadge = badgeFor(rTitle, 'C++');
        const lBody = ct.leftImage
          ? `<div class="p-3 bg-white flex items-center justify-center flex-1"><img src="${ct.leftImage}" alt="${esc(lTitle)}" class="max-h-72 max-w-full object-contain rounded-lg" /></div>`
          : `<pre class="p-3.5 text-xs sm:text-[13px] font-mono leading-relaxed text-slate-800 dark:text-slate-100 bg-slate-50/60 dark:bg-slate-950/60 overflow-x-auto whitespace-pre m-0 flex-1" style="white-space:pre;word-break:normal;overflow-wrap:normal;"><code style="white-space:pre;word-break:normal;">${esc(ct.leftCode || '')}</code></pre>`;
        const rBody = ct.rightImage
          ? `<div class="p-3 bg-white flex items-center justify-center flex-1"><img src="${ct.rightImage}" alt="${esc(rTitle)}" class="max-h-72 max-w-full object-contain rounded-lg" /></div>`
          : `<pre class="p-3.5 text-xs sm:text-[13px] font-mono leading-relaxed text-slate-800 dark:text-slate-100 bg-slate-50/60 dark:bg-slate-950/60 overflow-x-auto whitespace-pre m-0 flex-1" style="white-space:pre;word-break:normal;overflow-wrap:normal;"><code style="white-space:pre;word-break:normal;">${esc(ct.rightCode || '')}</code></pre>`;
        return `
          <div class="my-3.5 rounded-2xl overflow-hidden border border-sky-200 dark:border-slate-700 shadow-sm bg-white dark:bg-slate-900">
            <div class="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-sky-200 dark:divide-slate-700">
              <div class="flex flex-col min-w-0">
                <div class="px-3.5 py-2 bg-sky-50 dark:bg-slate-800 border-b border-sky-200/80 dark:border-slate-700 flex items-center justify-between gap-2">
                  <span class="text-xs font-extrabold text-sky-900 dark:text-sky-300">${esc(lTitle)}</span>
                  <span class="px-2 py-0.5 rounded-md bg-sky-600 text-white text-[10px] font-mono font-bold">${lBadge}</span>
                </div>
                ${lBody}
              </div>
              <div class="flex flex-col min-w-0">
                <div class="px-3.5 py-2 bg-sky-50 dark:bg-slate-800 border-b border-sky-200/80 dark:border-slate-700 flex items-center justify-between gap-2">
                  <span class="text-xs font-extrabold text-sky-900 dark:text-sky-300">${esc(rTitle)}</span>
                  <span class="px-2 py-0.5 rounded-md bg-slate-700 text-white text-[10px] font-mono font-bold">${rBadge}</span>
                </div>
                ${rBody}
              </div>
            </div>
          </div>
          ${ct.afterText ? `<div class="mt-2.5 text-slate-900 dark:text-slate-100 font-medium leading-relaxed whitespace-pre-line">${esc(ct.afterText)}</div>` : ''}
        `;
      }

      function renderOptHtml(opt, maxH = 'max-h-24') {
        const s = String(opt || '');
        if (s.startsWith('data:image/')) {
          return `<img src="${s}" alt="Phương án" class="${maxH} max-w-full object-contain rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1 inline-block align-middle" />`;
        }
        return renderRichMathHtml(s);
      }
      function getAllExams() {
        return [...state.customExams, ...DEFAULT_EXAMS];
      }

      function canAccessTeacher() {
        return Boolean(state.user && (state.user.role === 'teacher' || state.user.role === 'admin'));
      }

      function canAccessAdmin() {
        if (!state.user || state.user.role !== 'admin') return false;
        const verified = (state.accounts || []).find(a => a.id === state.user.id && a.email === state.user.email);
        return Boolean(verified && verified.role === 'admin' && verified.active !== false);
      }

      function canDeleteExam(exam) {
        if (!state.user || !exam) return false;
        if (state.user.role === 'admin') return true;
        if (state.user.role === 'teacher') {
          return Boolean(exam.isCustom && exam.authorId && exam.authorId === state.user.id);
        }
        return false;
      }

      function deleteExamById(examId) {
        const exam = getAllExams().find(e => e.id === examId);
        if (!exam) return;
        if (!canDeleteExam(exam)) {
          showToast('Bạn không có quyền xóa bài kiểm tra này.', 'error');
          return;
        }
        openConfirm('Xóa bài kiểm tra này?', `Bài "${exam.title}" sẽ bị gỡ khỏi hệ thống DKSCHOOL. Tiếp tục?`, () => {
          state.customExams = state.customExams.filter(e => e.id !== examId);
          safeSet(STORAGE_KEYS.CUSTOM_EXAMS, state.customExams);
          if (state.bookmarks.includes(examId)) {
            state.bookmarks = state.bookmarks.filter(b => b !== examId);
            safeSet(STORAGE_KEYS.BOOKMARKS, state.bookmarks);
            syncCloudPersonalProgress();
          }
          const savedExam = safeGet(STORAGE_KEYS.EXAM_AUTOSAVE, null);
          if (savedExam && savedExam.exam && savedExam.exam.id === examId) clearExamAutosave();
          syncCloudExamDelete(examId);
          showToast('Đã xóa bài kiểm tra khỏi hệ thống.', 'info');
          render();
        });
      }

      // =========================================================
      // 3. HELPERS & SCORING ENGINE
      // =========================================================
      const _pendingMathEls = new Set();
      let _mathRetryTimer = null;
      let _mathObsInit = false;

      function _flushMathQueue() {
        if (typeof window.renderMathInElement !== 'function') return false;
        const list = Array.from(_pendingMathEls);
        _pendingMathEls.clear();
        list.forEach(node => {
          if (node && node.isConnected) renderMathInContainer(node);
        });
        return true;
      }

      function renderMathInContainer(el) {
        if (!el) return;
        if (typeof window.renderMathInElement !== 'function') {
          _pendingMathEls.add(el);
          if (!_mathRetryTimer) {
            let tries = 0;
            _mathRetryTimer = setInterval(() => {
              tries++;
              if (_flushMathQueue() || tries > 200) {
                clearInterval(_mathRetryTimer);
                _mathRetryTimer = null;
              }
            }, 60);
          }
          return;
        }
        try {
          window.renderMathInElement(el, {
            delimiters: [
              { left: '$$', right: '$$', display: true },
              { left: '$', right: '$', display: false },
              { left: '\\(', right: '\\)', display: false },
              { left: '\\[', right: '\\]', display: true }
            ],
            ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
            throwOnError: false,
            macros: { '\\xrightleftharpoons': '\\overset{#1}{\\rightleftharpoons}' },
            strict: false
          });
        } catch {}
        if (!_mathObsInit && typeof MutationObserver === 'function') {
          const appRoot = document.getElementById('appMain');
          if (appRoot) {
            _mathObsInit = true;
            let rafId = 0;
            const obs = new MutationObserver(() => {
              if (rafId) return;
              rafId = requestAnimationFrame(() => {
                rafId = 0;
                renderMathInContainer(appRoot);
              });
            });
            obs.observe(appRoot, { childList: true, subtree: true });
          }
        }
      }

      function escNl2Br(str) {
        const raw = String(str ?? '');
        const html = renderRichMathHtml(raw);
        const parts = html.split(/(<div class="dk-md-table-wrap[\s\S]*?<\/div>|\$\$[\s\S]*?\$\$|\$[^\n$]*?\$)/g);
        return parts.map((p, idx) => (idx % 2 === 1 ? p : p.replace(/\n/g, '<br/>'))).join('');
      }

      const SUBJECT_SYMBOL_PACKS = {
        toan: {
          label: 'Toán (LaTeX)',
          items: [
            { t: 'a/b', v: '$\\frac{a}{b}$', tip: 'Phân số' },
            { t: '√x', v: '$\\sqrt{x}$', tip: 'Căn bậc 2' },
            { t: 'ⁿ√x', v: '$\\sqrt[n]{x}$', tip: 'Căn bậc n' },
            { t: 'xⁿ', v: '$x^{n}$', tip: 'Lũy thừa' },
            { t: 'xₙ', v: '$x_{n}$', tip: 'Chỉ số dưới' },
            { t: '∫', v: '$\\int_{a}^{b} f(x)\\,dx$', tip: 'Tích phân' },
            { t: 'lim', v: '$\\lim_{x \\to 0} f(x)$', tip: 'Giới hạn' },
            { t: '∑', v: '$\\sum_{i=1}^{n} a_i$', tip: 'Tổng Sigma' },
            { t: 'v⃗', v: '$\\vec{a}$', tip: 'Vectơ' },
            { t: 'Hệ PT', v: '$$\\begin{cases} ax + by = c \\\\ dx + ey = f \\end{cases}$$', tip: 'Hệ phương trình' },
            { t: 'logₐb', v: '$\\log_{a} b$', tip: 'Lôgarit' },
            { t: '≤', v: '$\\le$', tip: 'Nhỏ hơn hoặc bằng' },
            { t: '≥', v: '$\\ge$', tip: 'Lớn hơn hoặc bằng' },
            { t: '≠', v: '$\\ne$', tip: 'Khác' },
            { t: '±', v: '$\\pm$', tip: 'Cộng trừ' },
            { t: '∞', v: '$\\infty$', tip: 'Vô cực' },
            { t: '∈', v: '$\\in$', tip: 'Thuộc' },
            { t: '∀', v: '$\\forall$', tip: 'Với mọi' },
            { t: '∃', v: '$\\exists$', tip: 'Tồn tại' },
            { t: 'π', v: '$\\pi$', tip: 'Pi' },
            { t: 'Δ', v: '$\\Delta$', tip: 'Delta' }
          ]
        },
        ly: {
          label: 'Vật lí',
          items: [
            { t: 'Ω', v: '$\\Omega$', tip: 'Ôm (điện trở)' },
            { t: 'μ', v: '$\\mu$', tip: 'Micro' },
            { t: 'λ', v: '$\\lambda$', tip: 'Bước sóng' },
            { t: 'ω', v: '$\\omega$', tip: 'Tần số góc' },
            { t: 'φ', v: '$\\varphi$', tip: 'Pha ban đầu' },
            { t: 'α/β/γ', v: '$\\alpha, \\beta, \\gamma$', tip: 'Tia phóng xạ' },
            { t: 'F⃗=ma⃗', v: '$\\vec{F} = m\\vec{a}$', tip: 'Định luật II Newton' },
            { t: 'T=2π√(l/g)', v: '$T = 2\\pi\\sqrt{\\frac{l}{g}}$', tip: 'Chu kỳ con lắc đơn' },
            { t: 'I=U/R', v: '$I = \\frac{U}{R}$', tip: 'Định luật Ôm' },
            { t: 'E=mc²', v: '$E = mc^{2}$', tip: 'Năng lượng Einstein' },
            { t: '°C', v: '$^\\circ\\text{C}$', tip: 'Độ C' },
            { t: 'm/s²', v: '$\\text{m/s}^2$', tip: 'Gia tốc' }
          ]
        },
        hoa: {
          label: 'Hóa học (\\ce)',
          items: [
            { t: 'H₂SO₄', v: '$\\ce{H2SO4}$', tip: 'Công thức hóa học' },
            { t: '→', v: '$\\ce{A + B -> C + D}$', tip: 'Phản ứng 1 chiều' },
            { t: '⇌', v: '$\\ce{A + B <=> C + D}$', tip: 'Phản ứng thuận nghịch' },
            { t: 't°', v: '$\\ce{->[t^\\circ]}$', tip: 'Mũi tên nhiệt độ' },
            { t: 'Fe³⁺', v: '$\\ce{Fe^{3+}}$', tip: 'Ion dương' },
            { t: 'SO₄²⁻', v: '$\\ce{SO4^{2-}}$', tip: 'Ion âm' },
            { t: '↓', v: '$\\downarrow$', tip: 'Kết tủa' },
            { t: '↑', v: '$\\uparrow$', tip: 'Bay hơi' },
            { t: 'Đồng vị', v: '$^{14}_{6}\\text{C}$', tip: 'Ký hiệu hạt nhân' },
            { t: 'pH', v: '$\\text{pH} = -\\log[\\text{H}^+]$', tip: 'Công thức pH' }
          ]
        },
        sinh: {
          label: 'Sinh học',
          items: [
            { t: 'P: Aa×Aa', v: '$P:\\; Aa \\times Aa$', tip: 'Phép lai' },
            { t: 'Liên kết', v: '$\\frac{AB}{ab}$', tip: 'Gen liên kết' },
            { t: '2n=46', v: '$2n = 46$', tip: 'Bộ NST lưỡng bội' },
            { t: 'ADN 5′-3′', v: "$5'\\text{--ATG--}3'$", tip: 'Chiều mạch ADN' },
            { t: 'H=2A+3G', v: '$H = 2A + 3G$', tip: 'Liên kết hiđrô' },
            { t: 'L=N/2×3,4Å', v: '$L = \\frac{N}{2} \\times 3{,}4\\,\\text{\\AA}$', tip: 'Chiều dài ADN' }
          ]
        },
        tin: {
          label: 'Tin học',
          items: [
            { t: 'O(n log n)', v: '$O(n \\log n)$', tip: 'Độ phức tạp' },
            { t: 'O(n²)', v: '$O(n^2)$', tip: 'Độ phức tạp bậc 2' },
            { t: '∧ (AND)', v: '$\\land$', tip: 'Phép hội AND' },
            { t: '∨ (OR)', v: '$\\lor$', tip: 'Phép tuyển OR' },
            { t: '¬ (NOT)', v: '$\\neg$', tip: 'Phép phủ định' },
            { t: '⊕ (XOR)', v: '$\\oplus$', tip: 'Phép XOR' },
            { t: '⇒', v: '$\\Rightarrow$', tip: 'Kéo theo' },
            { t: '(1011)₂', v: '$(1011)_2$', tip: 'Hệ nhị phân' },
            { t: '←', v: '$\\leftarrow$', tip: 'Phép gán' }
          ]
        }
      };

      function esc(str) {
        return String(str ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }
      function _dkNormalizeLatexStars(tex) {
        // Replace bare multiplication '*' with '\cdot ' while keeping superscripts ^*, ^{*} and starred envs like aligned*
        let out = String(tex || '');
        out = out.replace(/\\ast\b/g, '\\cdot ');
        out = out.replace(/\*/g, (m, offset, full) => {
          const prev = full.slice(Math.max(0, offset - 2), offset);
          const next = full.slice(offset + 1, offset + 2);
          if (prev.endsWith('^') || prev.endsWith('^{') || next === '}' || /[a-zA-Z]/.test(prev.slice(-1)) && next === '}') return '*';
          // Preserve \begin{aligned*} / \end{aligned*}
          if (full.slice(Math.max(0, offset - 15), offset + 2).match(/\\(?:begin|end)\{[a-zA-Z]+\*\}/)) return '*';
          return ' \\cdot ';
        });
        return out;
      }

      function renderRichMathHtml(rawText) {
        const str = String(rawText == null ? '' : rawText);
        if (!str) return '';
        const tokens = [];
        const masked = str.replace(/(\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])+\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/g, (m) => {
          const idx = tokens.length;
          tokens.push(_dkNormalizeLatexStars(m));
          return `@@DKRM_${idx}@@`;
        });
        let html = esc(masked);
        html = html.replace(/\*\*((?:(?!\*\*)[\s\S])+?)\*\*/g, '<strong class="font-bold text-slate-900 dark:text-white">$1</strong>');
        html = html.replace(/(^|[\s(\[“"'])(?:\*)([^\s*][^\n*]*?[^\s*]|[^\s*])(?:\*)(?=$|[\s.,;:!?\)\]”"'])/g, '$1<em>$2</em>');
        html = html.replace(/`([^`]+)`/g, '<code class="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[0.9em] font-mono">$1</code>');
        html = html.replace(/@@DKRM_(\d+)@@/g, (_, idx) => tokens[Number(idx)] || '');
        return html;
      }


      function showToast(msg, type = 'info') {
        const container = document.getElementById('toastContainer');
        const colors = {
          info: 'bg-knavy text-white border-ksky/40',
          success: 'bg-emerald-700 text-white border-emerald-400/40',
          warn: 'bg-amber-600 text-white border-amber-300/40',
          error: 'bg-rose-700 text-white border-rose-400/40'
        };
        const el = document.createElement('div');
        el.className = `pointer-events-auto px-4 py-3 rounded-xl shadow-lg border text-sm font-medium animate-fade ${colors[type] || colors.info}`;
        el.textContent = msg;
        container.appendChild(el);
        setTimeout(() => {
          el.style.opacity = '0';
          el.style.transition = 'opacity 0.25s';
          setTimeout(() => el.remove(), 260);
        }, 3200);
      }

      function openImageLightbox(src) {
        if (!src) return;
        const img = document.getElementById('lightboxImg');
        const modal = document.getElementById('imgLightboxModal');
        if (img && modal) {
          img.src = src;
          modal.classList.remove('hidden');
        }
      }

      function compressImageFile(file, callback) {
        if (!file || !file.type.startsWith('image/')) {
          showToast('Vui lòng chọn tệp hình ảnh hợp lệ (PNG, JPG, WebP...).', 'warn');
          return;
        }
        const reader = new FileReader();
        reader.onload = (ev) => {
          const img = new Image();
          img.onload = () => {
            const maxW = 900;
            let w = img.width;
            let h = img.height;
            if (w > maxW) {
              h = Math.round((h * maxW) / w);
              w = maxW;
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
            callback(dataUrl);
          };
          img.onerror = () => showToast('Không đọc được hình ảnh này.', 'error');
          img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
      }

      function openConfirm(title, message, onConfirm) {
        document.getElementById('confirmTitle').textContent = title;
        document.getElementById('confirmMessage').textContent = message;
        confirmCallback = onConfirm;
        const cancelBtn = document.getElementById('confirmCancelBtn');
        const okBtn = document.getElementById('confirmOkBtn');
        const isInfoOnly = typeof onConfirm !== 'function';
        if (cancelBtn) cancelBtn.classList.toggle('hidden', isInfoOnly);
        if (okBtn) okBtn.textContent = isInfoOnly ? 'Đã hiểu' : 'Xác nhận';
        document.getElementById('confirmModal').classList.remove('hidden');
      }

      function formatTime(totalSec) {
        const s = Math.max(0, Math.floor(totalSec));
        const m = Math.floor(s / 60);
        const rem = s % 60;
        return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
      }

      function normalizeShortAnswer(val) {
        let s = String(val ?? '').trim().replace(/\s+/g, '').replace(/,/g, '.').toLowerCase();
        if (!s) return '';
        if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) {
          const n = Number(s);
          if (Number.isFinite(n)) return Object.is(n, -0) ? '0' : String(n);
        }
        return s;
      }

      function calcQuestionScore(q, userAns, examTerm = 'thpt', examSubject = 'toan') {
        const bp = getExamBlueprint(examTerm, examSubject);
        if (q.type === 'mcq') {
          const pts = Number(q.points) > 0 ? Number(q.points) : getQuestionDefaultPoints(examTerm, examSubject, 'mcq');
          const isCorrect = userAns !== undefined && userAns !== null && Number(userAns) === Number(q.answer);
          return { earned: isCorrect ? pts : 0, max: pts, status: isCorrect ? 'correct' : 'wrong' };
        }
        if (q.type === 'multi') {
          const pts = Number(q.points) > 0 ? Number(q.points) : getQuestionDefaultPoints(examTerm, examSubject, 'multi');
          const expected = [...(q.answers || [])].map(Number).sort((a, b) => a - b);
          const picked = Array.isArray(userAns) ? [...new Set(userAns.map(Number))].sort((a, b) => a - b) : [];
          const isCorrect = expected.length > 0 && expected.length === picked.length && expected.every((v, i) => v === picked[i]);
          return { earned: isCorrect ? pts : 0, max: pts, status: isCorrect ? 'correct' : 'wrong' };
        }
        if (q.type === 'tf') {
          const ansObj = userAns || {};
          let rightCount = 0;
          (q.statements || []).forEach((st, idx) => {
            if (ansObj[idx] === st.answer) rightCount++;
          });
          const scaleByRight = bp.tfScale || { 4: 1.0, 3: 0.5, 2: 0.25, 1: 0.1, 0: 0 };
          const baseMax = scaleByRight[4] || 1.0;
          const customMax = Number(q.points) > 0 ? Number(q.points) : baseMax;
          const rawVal = scaleByRight[rightCount] ?? 0;
          const earned = customMax === baseMax ? rawVal : Math.round((rawVal / baseMax) * customMax * 100) / 100;
          const wrongCount = (q.statements || []).length - rightCount;
          return { earned, max: customMax, rightCount, wrongCount, status: rightCount === (q.statements || []).length ? 'correct' : (rightCount > 0 ? 'partial' : 'wrong') };
        }
        if (q.type === 'match') {
          const ansObj = userAns || {};
          const pairs = q.pairs || [];
          let rightPairs = 0;
          pairs.forEach((p, idx) => {
            if (ansObj[idx] && String(ansObj[idx]).toUpperCase() === String(p.answer || '').toUpperCase()) rightPairs++;
          });
          const maxPts = Number(q.points) > 0 ? Number(q.points) : (examTerm === 'vsat' ? 6 : 1.0);
          const perPair = maxPts / Math.max(1, pairs.length);
          const earned = Math.round(perPair * rightPairs * 100) / 100;
          return { earned, max: maxPts, rightPairs, totalPairs: pairs.length, status: rightPairs === pairs.length ? 'correct' : (rightPairs > 0 ? 'partial' : 'wrong') };
        }
        if (q.type === 'short') {
          const pts = Number(q.points) > 0 ? Number(q.points) : getQuestionDefaultPoints(examTerm, examSubject, 'short');
          const isCorrect = userAns !== undefined && normalizeShortAnswer(userAns) === normalizeShortAnswer(q.answer) && normalizeShortAnswer(userAns) !== '';
          return { earned: isCorrect ? pts : 0, max: pts, status: isCorrect ? 'correct' : 'wrong' };
        }
        if (q.type === 'essay') {
          const maxPts = Number(q.points) > 0 ? Number(q.points) : getQuestionDefaultPoints(examTerm, examSubject, 'essay');
          const text = String(userAns || '').trim();
          const words = text ? text.split(/\s+/).length : 0;
          return { earned: 0, max: maxPts, words, essayPending: true, status: 'pending' };
        }
        return { earned: 0, max: Number(q.points) || 0, status: 'wrong' };
      }

      function gradeLabel(g) {
        if (g === '10') return 'Lớp 10';
        if (g === '11') return 'Lớp 11';
        if (g === '12') return 'Lớp 12';
        if (g === 'rieng') return 'Các kì thi riêng';
        return 'Tất cả khối';
      }

      function gradeBadgeCls(g) {
        if (g === '10') return 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
        if (g === '11') return 'bg-indigo-50 text-indigo-800 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800';
        if (g === 'rieng') return 'bg-amber-50 text-amber-900 border border-amber-200 dark:bg-amber-950/60 dark:text-kyellow dark:border-amber-800';
        return 'bg-sky-50 text-sky-800 border border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800';
      }

      function termLabel(term) {
        if (term === 'gk1') return 'Giữa học kì 1';
        if (term === 'ck1') return 'Cuối học kì 1';
        if (term === 'gk2') return 'Giữa học kì 2';
        if (term === 'ck2') return 'Cuối học kì 2';
        if (term === 'thpt') return 'Thi Tốt nghiệp THPT';
        if (term === 'vsat') return 'V-SAT';
        if (term === 'hsca') return 'H-SCA';
        if (term === 'vact') return 'V-ACT';
        if (term === 'spt') return 'SPT';
        return 'Tất cả kỳ thi';
      }

      function subTypeLabel(subType) {
        const map = {
          'chinh-thuc': 'Đề kiểm tra',
          'on-tap': 'Đề ôn tập',
          'thuong-xuyen': 'Thường xuyên',
          'giua-ki': 'Giữa học kì',
          'cuoi-ki': 'Cuối học kì',
          'minh-hoa': 'Đề Minh họa & Bộ GD&ĐT',
          'truong-so': 'Đề Trường & Sở GD',
          'live': 'Thi thử trực tuyến',
          'chuyen-de': 'Ôn theo chuyên đề',
          'luyen-de': 'Luyện đề',
          'tai-lieu': 'Tài liệu tham khảo'
        };
        return map[subType] || subType;
      }

      function subjectName(id) {
        const found = SUBJECTS.find(s => s.id === id);
        return found ? found.name : id;
      }

      function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
        } else {
          fallbackCopy(text);
        }
      }

      function fallbackCopy(text) {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (e) {}
        ta.remove();
      }

      // =========================================================
      // 4. HEADER & AUTOMATIC RESPONSIVE NAV SYNC
      // =========================================================
      function updateHeaderUI() {
        const isTeacherOrAdmin = canAccessTeacher();
        const isAdmin = canAccessAdmin();
        const isStaff = Boolean(state.user && (state.user.role === 'teacher' || state.user.role === 'admin'));

        const toggleEl = (id, hide) => {
          const el = document.getElementById(id);
          if (el) el.classList.toggle('hidden', hide);
        };

        toggleEl('navTeacherBtn', !isTeacherOrAdmin);
        toggleEl('mobTeacherTab', !isTeacherOrAdmin);
        toggleEl('navAdminBtn', !isAdmin);
        toggleEl('mobAdminTab', !isAdmin);
        toggleEl('navMistakesBtn', isStaff);
        toggleEl('mobMistakesTab', isStaff);

        document.querySelectorAll('.nav-btn').forEach(btn => {
          const isHidden = btn.classList.contains('hidden');
          const active = btn.dataset.nav === state.view || (state.view === 'exam' && btn.dataset.nav === 'dashboard');
          btn.className = `nav-btn px-4 py-1.5 rounded-full transition-all flex items-center gap-1.5 ${
            active ? 'bg-sky-600 text-white font-bold shadow-sm' : 'text-slate-700 dark:text-slate-200 hover:text-sky-700 dark:hover:text-sky-300'
          }${isHidden ? ' hidden' : ''}`;
        });

        document.querySelectorAll('.mob-tab').forEach(btn => {
          const isHidden = btn.classList.contains('hidden');
          const active = btn.dataset.nav === state.view || (state.view === 'exam' && btn.dataset.nav === 'dashboard');
          btn.className = `mob-tab flex-1 min-w-0 relative flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 rounded-xl text-[10px] font-semibold transition-colors ${
            active ? 'text-kskyDark dark:text-ksky bg-sky-50 dark:bg-sky-950/40' : 'text-slate-600 dark:text-slate-300'
          }${isHidden ? ' hidden' : ''}`;
        });

        const mCount = state.mistakes.length;
        ['navMistakeBadge', 'mobileMistakeBadge'].forEach(id => {
          const el = document.getElementById(id);
          if (!el) return;
          if (mCount > 0) {
            el.textContent = mCount;
            el.classList.remove('hidden');
          } else {
            el.classList.add('hidden');
          }
        });

        const userArea = document.getElementById('userArea');
        if (state.user) {
          const roleText = state.user.role === 'admin' ? 'Admin' : (state.user.role === 'teacher' ? 'Giáo viên' : `Lớp ${state.user.grade || '12'} · ${state.user.combo || 'A01'}`);
          const avatarHtml = state.user.avatar
            ? `<img src="${state.user.avatar}" alt="Ảnh đại diện" class="w-8 h-8 rounded-full object-cover border border-sky-200 dark:border-slate-600 shrink-0" />`
            : `<div class="w-8 h-8 rounded-full bg-sky-600 text-white font-extrabold text-xs flex items-center justify-center shrink-0">${esc((state.user.name || 'U').charAt(0).toUpperCase())}</div>`;

          userArea.innerHTML = `
            <div class="relative" id="userMenuWrapper">
              <button type="button" id="userAvatarMenuBtn" aria-haspopup="true" aria-expanded="false" class="flex items-center gap-2 p-1 sm:pr-2.5 rounded-full bg-sky-50 dark:bg-slate-800 hover:bg-sky-100/80 dark:hover:bg-slate-700 border border-sky-200/80 dark:border-slate-700 transition-colors">
                ${avatarHtml}
                <div class="hidden sm:block text-left leading-tight">
                  <div class="text-xs font-bold text-knavy dark:text-white max-w-[115px] truncate">${esc(state.user.name)}</div>
                  <div class="text-[10px] text-sky-700 dark:text-sky-300 font-semibold">${esc(roleText)}</div>
                </div>
                <svg class="w-3.5 h-3.5 text-slate-500 dark:text-slate-300 hidden sm:block shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7"/></svg>
              </button>

              <div id="userAvatarDropdown" class="hidden absolute right-0 mt-2 w-64 rounded-2xl bg-white dark:bg-slate-900 border border-sky-100 dark:border-slate-700 shadow-xl py-2 z-50 animate-fade">
                <div class="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 space-y-0.5">
                  <div class="text-sm font-extrabold text-slate-900 dark:text-white truncate">${esc(state.user.name || '')}</div>
                  <div class="text-xs text-slate-500 dark:text-slate-400 truncate">${esc(state.user.email || '')}</div>
                  <div class="text-[11px] text-slate-600 dark:text-slate-300 pt-0.5">Số báo danh: <span class="font-mono font-bold text-sky-800 dark:text-sky-300">${esc(getUserExamCode(state.user))}</span></div>
                </div>
                <div class="py-1">
                  <button type="button" id="menuMyProfileBtn" class="w-full px-4 py-2.5 text-left text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-sky-50 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors">
                    <svg class="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"/></svg>
                    <span>Thông tin của tôi</span>
                  </button>
                  <button type="button" id="menuMyResultsBtn" class="w-full px-4 py-2.5 text-left text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-sky-50 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors">
                    <svg class="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>
                    <span>Kết quả của tôi</span>
                  </button>
                </div>
                <div class="my-1 border-t border-slate-100 dark:border-slate-800"></div>
                <button type="button" id="menuLogoutBtn" class="w-full px-4 py-2.5 text-left text-xs sm:text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2.5 transition-colors">
                  <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"/></svg>
                  <span>Đăng xuất</span>
                </button>
              </div>
            </div>
          `;

          const menuBtn = document.getElementById('userAvatarMenuBtn');
          const menuBox = document.getElementById('userAvatarDropdown');
          menuBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const willOpen = menuBox.classList.contains('hidden');
            menuBox.classList.toggle('hidden', !willOpen);
            menuBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
          });
          document.getElementById('menuMyProfileBtn').addEventListener('click', () => {
            menuBox.classList.add('hidden');
            navigate('profile');
          });
          document.getElementById('menuMyResultsBtn').addEventListener('click', () => {
            menuBox.classList.add('hidden');
            navigate('myresults');
          });
          document.getElementById('menuLogoutBtn').addEventListener('click', async () => {
            menuBox.classList.add('hidden');
            if (cloud.unsubSession) { cloud.unsubSession(); cloud.unsubSession = null; }
            setCurrentDeviceSessionToken('');
            if (cloud.ready) {
              try { await cloud.sdk.signOut(cloud.auth); } catch (e) {}
            }
            clearSensitiveSessionData();
            updateHeaderUI();
            showToast('Đã đăng xuất an toàn và xóa dữ liệu phiên.', 'info');
            navigate('dashboard');
          });
        } else {
          userArea.innerHTML = `
            <button type="button" id="openAuthBtn" class="px-4 py-2 rounded-full bg-sky-500 hover:bg-sky-600 text-white font-bold text-xs sm:text-sm shadow-sm transition-colors">
              Đăng nhập
            </button>
          `;
          document.getElementById('openAuthBtn').addEventListener('click', () => openAuthModal('login'));
        }
      }

      // =========================================================
      // 5. VIEW 1: REDESIGNED DIRECTORY LAYOUT (MỤC LỤC) & EXAM LIST
      // =========================================================
      function getEmbedUrlForMaterial(rawUrl) {
        const u = safeExternalUrl(rawUrl);
        if (!u) return '';
        const gdMatch = u.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
        if (gdMatch) return `https://drive.google.com/file/d/${gdMatch[1]}/preview`;
        const gdocMatch = u.match(/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([a-zA-Z0-9_-]+)/i);
        if (gdocMatch) return `https://docs.google.com/${gdocMatch[1]}/d/${gdocMatch[2]}/preview`;
        const ytWatch = u.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{6,})/i);
        if (ytWatch) return `https://www.youtube.com/embed/${ytWatch[1]}`;
        return u;
      }

      function getMaterialFormatMeta(m) {
        const u = (m.url || '').toLowerCase();
        const fn = (m.fileName || '').toLowerCase();
        const fd = m.fileData || '';
        if (fd.startsWith('data:application/pdf') || fn.endsWith('.pdf') || u.endsWith('.pdf')) {
          return {
            tag: 'PDF',
            bg: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
            icon: '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z"/><path stroke-linecap="round" stroke-linejoin="round" d="M9 13h6M9 17h4"/></svg>'
          };
        }
        if (/youtube\.com|youtu\.be/i.test(u)) {
          return {
            tag: 'Video',
            bg: 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
            icon: '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"/><path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>'
          };
        }
        if (/drive\.google\.com|docs\.google\.com/i.test(u)) {
          return {
            tag: 'Drive',
            bg: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
            icon: '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>'
          };
        }
        if (fd.startsWith('data:image/') || /\.(png|jpe?g|gif|webp)$/i.test(fn)) {
          return {
            tag: 'Hình ảnh',
            bg: 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
            icon: '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>'
          };
        }
        if (fn) {
          return {
            tag: 'Tệp tin',
            bg: 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
            icon: '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>'
          };
        }
        return {
          tag: 'Cổng chính thức',
          bg: 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
          icon: '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"/></svg>'
        };
      }

      function toggleSaveMaterial(matId) {
        const list = Array.isArray(state.savedMaterials) ? [...state.savedMaterials] : [];
        const idx = list.indexOf(matId);
        if (idx >= 0) {
          list.splice(idx, 1);
          showToast('Đã bỏ lưu tài liệu.', 'info');
        } else {
          list.unshift(matId);
          showToast('Đã lưu tài liệu vào mục Đã lưu!', 'success');
        }
        state.savedMaterials = list;
        safeSet('dkschool_saved_materials_v1', list);
      }

      function dataUriToBlobUrl(dataUri, fallbackMime) {
        try {
          const parts = String(dataUri || '').split(',');
          if (parts.length < 2) return dataUri;
          const mimeMatch = parts[0].match(/:(.*?);/);
          const mime = mimeMatch ? mimeMatch[1] : (fallbackMime || 'application/octet-stream');
          const bin = atob(parts[1]);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return URL.createObjectURL(new Blob([bytes], { type: mime }));
        } catch (e) {
          return dataUri;
        }
      }

      function openMaterialViewerModal(matId) {
        const m = getAllMaterials().find(item => item.id === matId);
        if (!m) { showToast('Không tìm thấy tài liệu.', 'warn'); return; }
        const old = document.getElementById('materialViewerModal');
        if (old) old.remove();

        const linkUrl = safeExternalUrl(m.url);
        const embedUrl = getEmbedUrlForMaterial(linkUrl);
        const isNativeEmbed = Boolean(embedUrl && /drive\.google\.com|docs\.google\.com|youtube\.com\/embed/i.test(embedUrl));
        const hasFile = Boolean(m.fileData && m.fileName);
        const fLower = (m.fileName || '').toLowerCase();
        const isImgFile = hasFile && (m.fileData.startsWith('data:image/') || /\.(png|jpe?g|gif|webp)$/i.test(fLower));
        const isPdfFile = hasFile && (m.fileData.startsWith('data:application/pdf') || fLower.endsWith('.pdf'));
        const isTxtFile = hasFile && (m.fileData.startsWith('data:text/') || fLower.endsWith('.txt'));
        const hasNativeContent = Boolean((Array.isArray(m.sections) && m.sections.length) || (m.content && m.content.trim()));
        const subjBadge = m.subject === 'all' ? 'Tất cả môn' : subjectName(m.subject);
        const isSaved = (state.savedMaterials || []).includes(m.id);
        let createdBlobUrl = '';

        let bodyHtml = '';
        if (isImgFile) {
          bodyHtml = `
            <div class="w-full h-full overflow-auto flex items-center justify-center p-5 bg-slate-100/80 dark:bg-slate-950">
              <img src="${m.fileData}" alt="${esc(m.title)}" class="max-w-full max-h-full object-contain rounded-2xl shadow-lg bg-white border border-slate-200" />
            </div>
          `;
        } else if (isPdfFile) {
          createdBlobUrl = dataUriToBlobUrl(m.fileData, 'application/pdf');
          bodyHtml = `
            <div class="w-full h-full flex flex-col bg-slate-100 dark:bg-slate-950">
              <iframe src="${createdBlobUrl}" title="${esc(m.title)}" class="flex-1 w-full border-0 bg-white"></iframe>
            </div>
          `;
        } else if (isTxtFile) {
          let txtPreview = '';
          try {
            const b64 = m.fileData.split(',')[1] || '';
            txtPreview = decodeURIComponent(escape(atob(b64)));
          } catch (e) { txtPreview = 'Không thể giải mã văn bản xem trước. Hãy bấm Tải tệp để xem.'; }
          bodyHtml = `<pre class="w-full h-full overflow-auto p-6 text-xs sm:text-sm font-mono whitespace-pre-wrap text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 leading-relaxed">${esc(txtPreview)}</pre>`;
        } else if (isNativeEmbed) {
          bodyHtml = `<iframe src="${esc(embedUrl)}" title="${esc(m.title)}" class="w-full h-full border-0 bg-white" allowfullscreen referrerpolicy="no-referrer-when-downgrade"></iframe>`;
        } else if (hasNativeContent) {
          const sectionsHtml = Array.isArray(m.sections) ? m.sections.map(sec => `
            <div class="p-4 sm:p-5 rounded-2xl bg-slate-50/90 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 space-y-2.5">
              <h4 class="font-extrabold text-sm sm:text-[15px] text-sky-800 dark:text-sky-300">${esc(sec.heading)}</h4>
              <ul class="space-y-2 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                ${(sec.items || []).map(it => `
                  <li class="flex items-start gap-2.5">
                    <span class="w-1.5 h-1.5 rounded-full bg-sky-500 mt-2 shrink-0"></span>
                    <span>${esc(it)}</span>
                  </li>
                `).join('')}
              </ul>
            </div>
          `).join('') : '';
          const freeTextHtml = m.content ? `<div class="p-5 rounded-2xl bg-slate-50/90 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line">${esc(m.content)}</div>` : '';
          bodyHtml = `
            <div class="w-full h-full overflow-y-auto custom-scroll p-5 sm:p-7 bg-white dark:bg-slate-900 space-y-4">
              <div class="max-w-3xl mx-auto space-y-4">
                ${sectionsHtml}
                ${freeTextHtml}
                ${linkUrl ? `
                  <div class="p-4 rounded-2xl bg-sky-50/90 dark:bg-sky-950/40 border border-sky-200/80 dark:border-sky-800 flex flex-wrap items-center justify-between gap-3">
                    <div class="min-w-0">
                      <div class="text-xs font-extrabold text-sky-900 dark:text-sky-200">Nguồn văn bản chính thức</div>
                      <div class="text-[11px] text-slate-600 dark:text-slate-400 truncate mt-0.5">${esc(linkUrl)}</div>
                    </div>
                    <a href="${esc(linkUrl)}" target="_blank" rel="noopener noreferrer" class="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold shadow-sm transition-colors shrink-0">Mở văn bản gốc ↗</a>
                  </div>
                ` : ''}
              </div>
            </div>
          `;
        } else if (hasFile) {
          bodyHtml = `
            <div class="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-slate-50 dark:bg-slate-900 space-y-4">
              <div class="w-16 h-16 rounded-2xl bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shadow-sm">
                <svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
              </div>
              <div class="space-y-1 max-w-md">
                <div class="font-extrabold text-base text-slate-900 dark:text-white">${esc(m.fileName)}</div>
                <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">Trình duyệt chưa hỗ trợ xem trực tiếp tệp Office cục bộ. Bạn tải tệp về máy để mở đầy đủ định dạng nhé.</p>
              </div>
              <a href="${m.fileData}" download="${esc(m.fileName)}" class="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold shadow-md transition-colors">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>
                <span>Tải tệp về máy</span>
              </a>
            </div>
          `;
        } else if (linkUrl) {
          bodyHtml = `
            <div id="matExternalFallback" class="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-slate-50 dark:bg-slate-900 space-y-4">
              <div class="w-16 h-16 rounded-2xl bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shadow-sm">
                <svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/></svg>
              </div>
              <div class="space-y-1.5 max-w-lg">
                <div class="font-extrabold text-base text-slate-900 dark:text-white">${esc(m.title)}</div>
                ${m.description ? `<p class="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">${esc(m.description)}</p>` : ''}
                <p class="text-[11px] text-slate-500 dark:text-slate-400">Trang web ngoài có thể chặn hiển thị nhúng vì chính sách bảo mật. Để xem trực tiếp trong khung, giáo viên nên dùng link <strong>Google Drive / Google Docs / YouTube</strong> hoặc tải file <strong>PDF</strong>.</p>
              </div>
              <div class="flex flex-wrap items-center justify-center gap-2.5">
                <a href="${esc(linkUrl)}" target="_blank" rel="noopener noreferrer" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-sky-700 hover:brightness-105 text-white text-xs font-extrabold shadow-md transition-all">Mở tài liệu gốc ↗</a>
                <button type="button" id="tryInlineEmbedBtn" class="px-4 py-2.5 rounded-xl border border-sky-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sky-700 dark:text-sky-300 text-xs font-bold hover:bg-sky-50 transition-colors">Thử nhúng tại đây</button>
              </div>
            </div>
          `;
        } else {
          bodyHtml = `<div class="p-10 text-center text-xs text-slate-500">Tài liệu này chưa có nội dung, đường dẫn hoặc tệp đính kèm.</div>`;
        }

        const modal = document.createElement('div');
        modal.id = 'materialViewerModal';
        modal.className = 'fixed inset-0 z-[92] bg-slate-950/65 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-5 animate-fade';
        modal.innerHTML = `
          <div id="matModalCard" class="bg-white dark:bg-slate-900 rounded-[24px] sm:rounded-[28px] border border-sky-200/90 dark:border-slate-700 shadow-2xl w-full max-w-5xl h-[90vh] flex flex-col overflow-hidden transition-all">
            <div class="bg-gradient-to-r from-sky-700 via-sky-600 to-sky-700 text-white px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 shrink-0">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span class="px-2 py-0.5 rounded-md bg-white/20 font-extrabold tracking-wide">${esc(subjBadge)}</span>
                  <span class="px-2 py-0.5 rounded-md bg-white/15 text-sky-50 border border-white/25 font-bold">${esc(m.category || 'Tài liệu tham khảo')}</span>
                  <span class="text-sky-100/90 truncate hidden sm:inline">${esc(m.author || 'DKSCHOOL')} · ${esc(m.createdAt || '')}</span>
                </div>
                <h3 class="font-extrabold text-sm sm:text-base mt-1 truncate" title="${esc(m.title)}">${esc(m.title)}</h3>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" id="matModalSaveBtn" title="Lưu tài liệu" class="px-2.5 py-1.5 rounded-xl ${isSaved ? 'bg-white text-sky-700' : 'bg-white/15 hover:bg-white/25 text-white'} text-xs font-bold transition-colors inline-flex items-center gap-1">
                  <span>${isSaved ? '★ Đã lưu' : '☆ Lưu'}</span>
                </button>
                <button type="button" id="matToggleFullBtn" title="Phóng to / Thu gọn" class="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold transition-colors hidden sm:inline-flex items-center gap-1">⛶ Toàn màn hình</button>
                ${hasFile ? `<a href="${m.fileData}" download="${esc(m.fileName)}" class="px-2.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold transition-colors">⬇ Tải tệp</a>` : ''}
                ${linkUrl ? `<a href="${esc(linkUrl)}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1.5 rounded-xl bg-white text-sky-800 hover:bg-sky-50 text-xs font-extrabold transition-colors">Tab mới ↗</a>` : ''}
                <button type="button" id="closeMatViewerBtn" class="w-8 h-8 rounded-xl bg-white/15 hover:bg-rose-500 text-white font-extrabold flex items-center justify-center transition-colors">✕</button>
              </div>
            </div>
            ${m.description && !hasNativeContent ? `<div class="px-4 sm:px-6 py-2.5 bg-slate-50/90 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 shrink-0 leading-relaxed">${esc(m.description)}</div>` : ''}
            <div id="matModalBody" class="flex-1 min-h-0 overflow-hidden">${bodyHtml}</div>
          </div>
        `;
        document.body.appendChild(modal);

        const closeModal = () => {
          document.removeEventListener('keydown', onEsc);
          if (createdBlobUrl && createdBlobUrl.startsWith('blob:')) {
            try { URL.revokeObjectURL(createdBlobUrl); } catch (e) {}
          }
          modal.remove();
        };
        const onEsc = (e) => { if (e.key === 'Escape') closeModal(); };
        document.addEventListener('keydown', onEsc);
        modal.querySelector('#closeMatViewerBtn').addEventListener('click', closeModal);
        modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

        const tryEmbedBtn = modal.querySelector('#tryInlineEmbedBtn');
        if (tryEmbedBtn && linkUrl) {
          tryEmbedBtn.addEventListener('click', () => {
            const bodyEl = modal.querySelector('#matModalBody');
            if (bodyEl) {
              bodyEl.innerHTML = `<iframe src="${esc(linkUrl)}" title="${esc(m.title)}" class="w-full h-full border-0 bg-white" referrerpolicy="no-referrer-when-downgrade"></iframe>`;
            }
          });
        }

        const saveBtn = modal.querySelector('#matModalSaveBtn');
        if (saveBtn) {
          saveBtn.addEventListener('click', () => {
            toggleSaveMaterial(m.id);
            const nowSaved = (state.savedMaterials || []).includes(m.id);
            saveBtn.className = `px-2.5 py-1.5 rounded-xl ${nowSaved ? 'bg-white text-sky-700' : 'bg-white/15 hover:bg-white/25 text-white'} text-xs font-bold transition-colors inline-flex items-center gap-1`;
            saveBtn.innerHTML = `<span>${nowSaved ? '★ Đã lưu' : '☆ Lưu'}</span>`;
            if (state.view === 'dashboard' && state.filters.subType === 'tai-lieu') render();
          });
        }
        const fullBtn = modal.querySelector('#matToggleFullBtn');
        const card = modal.querySelector('#matModalCard');
        if (fullBtn && card) {
          let isFull = false;
          fullBtn.addEventListener('click', () => {
            isFull = !isFull;
            card.classList.toggle('max-w-5xl', !isFull);
            card.classList.toggle('max-w-none', isFull);
            card.classList.toggle('h-[90vh]', !isFull);
            card.classList.toggle('h-[96vh]', isFull);
            fullBtn.textContent = isFull ? '🗗 Thu gọn' : '⛶ Toàn màn hình';
          });
        }
      }

      function buildReferenceMaterialsHtml() {
        const curTerm = state.filters.term || 'thpt';
        const curSubj = state.filters.subject || 'all';
        const curCat = state.materialCategory || 'all';
        const savedIds = Array.isArray(state.savedMaterials) ? state.savedMaterials : [];
        const q = (state.filters.search || '').trim().toLowerCase();

        const termMats = getAllMaterials().filter(m => {
          if (curTerm !== 'all' && m.term !== curTerm) return false;
          if (curSubj !== 'all' && m.subject !== 'all' && m.subject !== curSubj) return false;
          return true;
        });

        const categories = [
          { id: 'all', label: 'Tất cả' },
          { id: 'Tài liệu chính thức', label: 'Chính thức' },
          { id: 'Đề cương & Lý thuyết', label: 'Đề cương & Lý thuyết' },
          { id: 'Công thức & Sơ đồ tư duy', label: 'Công thức & Sơ đồ' },
          { id: 'Bộ đề tham khảo PDF', label: 'Bộ đề PDF' },
          { id: 'Video bài giảng', label: 'Video bài giảng' },
          { id: 'saved', label: '★ Đã lưu' }
        ];

        const countByCat = (cid) => {
          if (cid === 'all') return termMats.length;
          if (cid === 'saved') return termMats.filter(m => savedIds.includes(m.id)).length;
          return termMats.filter(m => (m.category || '') === cid).length;
        };

        const filteredMats = termMats.filter(m => {
          if (curCat === 'saved' && !savedIds.includes(m.id)) return false;
          if (curCat !== 'all' && curCat !== 'saved' && (m.category || '') !== curCat) return false;
          if (q) {
            const hay = [m.title, m.description, m.category, m.author, subjectName(m.subject)].filter(Boolean).join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        const termSubjects = getSubjectsForTerm(curTerm, curTerm === 'thpt' ? '12' : 'rieng', false);
        const canUpload = canAccessTeacher();
        const savedInTerm = termMats.filter(m => savedIds.includes(m.id)).length;

        return `
          <div class="space-y-4">
            <!-- Flagship Academic Library Header -->
            <div class="glass-panel rounded-3xl p-5 sm:p-6 border border-sky-200/80 dark:border-slate-800 bg-gradient-to-br from-sky-50/90 via-white to-sky-50/40 dark:from-slate-900 dark:via-slate-900 dark:to-slate-900 shadow-sm space-y-4">
              <div class="flex flex-wrap items-start justify-between gap-4">
                <div class="flex items-start gap-3.5 min-w-0">
                  <div class="w-12 h-12 rounded-2xl bg-gradient-to-br from-sky-600 to-sky-700 text-white flex items-center justify-center shadow-md shadow-sky-600/20 shrink-0">
                    <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"/></svg>
                  </div>
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="px-2.5 py-0.5 rounded-full bg-sky-100 dark:bg-sky-900/60 text-sky-800 dark:text-sky-200 text-[10px] font-extrabold uppercase tracking-wider">Thư viện học liệu DKSCHOOL</span>
                      <span class="text-[11px] font-semibold text-slate-500 dark:text-slate-400">${termMats.length} tài liệu · ${savedInTerm} đã lưu</span>
                    </div>
                    <h2 class="text-base sm:text-xl font-extrabold text-slate-900 dark:text-white mt-1 leading-tight">Tài liệu tham khảo — ${esc(termLabel(curTerm))}${curSubj !== 'all' ? ' · ' + esc(subjectName(curSubj)) : ''}</h2>
                    <p class="text-xs text-slate-600 dark:text-slate-300 mt-1">Đọc trực tiếp ngay trên trang với cửa sổ nổi, hỗ trợ PDF, Google Drive, sơ đồ tư duy và video bài giảng theo từng môn.</p>
                  </div>
                </div>
                ${canUpload ? `
                  <button type="button" id="toggleAddMaterialBtn" class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl ${state.showAddMaterialForm ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-white' : 'bg-gradient-to-r from-sky-600 to-sky-700 hover:brightness-105 text-white shadow-md shadow-sky-600/20'} text-xs font-extrabold transition-all shrink-0">
                    ${state.showAddMaterialForm ? '<span>✕ Đóng biểu mẫu</span>' : '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"/></svg><span>Đăng tài liệu mới</span>'}
                  </button>
                ` : ''}
              </div>

              <!-- Category Filter Strip -->
              <div class="flex flex-wrap items-center gap-1.5 pt-3 border-t border-sky-100/90 dark:border-slate-800">
                ${categories.map(cat => {
                  const cnt = countByCat(cat.id);
                  const active = curCat === cat.id;
                  return `
                    <button type="button" data-mat-cat="${esc(cat.id)}" class="mat-cat-btn px-3 py-1.5 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'bg-white dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 hover:border-sky-300 hover:text-sky-700'
                    }">
                      <span>${cat.label}</span>
                      <span class="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${active ? 'bg-white/25 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}">${cnt}</span>
                    </button>
                  `;
                }).join('')}
              </div>
            </div>

            <!-- Teacher / Admin Upload Panel -->
            ${canUpload && state.showAddMaterialForm ? `
              <form id="addMaterialForm" class="glass-panel rounded-3xl p-5 sm:p-6 border-2 border-sky-300/90 dark:border-sky-800 shadow-lg space-y-4 animate-fade">
                <div class="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <div class="font-extrabold text-sm sm:text-base text-slate-900 dark:text-white">Đăng tài liệu tham khảo mới</div>
                    <div class="text-[11px] text-slate-500 dark:text-slate-400">Hỗ trợ liên kết Google Drive, Google Docs/Slides, YouTube hoặc tải tệp trực tiếp (PDF, Word, ảnh ≤ 3MB).</div>
                  </div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">Kì thi</label>
                    <select id="matTermInp" class="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold outline-none focus:border-sky-500">
                      <option value="thpt" ${curTerm === 'thpt' ? 'selected' : ''}>Thi Tốt nghiệp THPT</option>
                      <option value="vsat" ${curTerm === 'vsat' ? 'selected' : ''}>Kì thi V-SAT</option>
                      <option value="hsca" ${curTerm === 'hsca' ? 'selected' : ''}>Kì thi H-SCA</option>
                      <option value="vact" ${curTerm === 'vact' ? 'selected' : ''}>Kì thi V-ACT</option>
                      <option value="spt" ${curTerm === 'spt' ? 'selected' : ''}>Kì thi SPT</option>
                    </select>
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">Môn học</label>
                    <select id="matSubjectInp" class="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold outline-none focus:border-sky-500">
                      <option value="all" ${curSubj === 'all' ? 'selected' : ''}>Chung tất cả các môn</option>
                      ${termSubjects.map(s => `<option value="${esc(s.id)}" ${curSubj === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
                    </select>
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">Phân loại học liệu</label>
                    <select id="matCategoryInp" class="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold outline-none focus:border-sky-500">
                      <option value="Đề cương & Lý thuyết">Đề cương &amp; Lý thuyết</option>
                      <option value="Công thức & Sơ đồ tư duy">Công thức &amp; Sơ đồ tư duy</option>
                      <option value="Bộ đề tham khảo PDF">Bộ đề tham khảo PDF</option>
                      <option value="Video bài giảng">Video bài giảng</option>
                      <option value="Tài liệu chính thức">Tài liệu chính thức</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">Tiêu đề tài liệu <span class="text-rose-500">*</span></label>
                  <input type="text" id="matTitleInp" required placeholder="VD: Sổ tay công thức Giải tích 12 & Hình học Oxyz ôn thi THPT..." class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm outline-none focus:border-sky-500 focus:ring-4 focus:ring-sky-500/15" />
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">Liên kết tài liệu (Drive / YouTube / Web PDF)</label>
                    <input type="url" id="matUrlInp" placeholder="https://drive.google.com/file/d/.../view" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs outline-none focus:border-sky-500 focus:ring-4 focus:ring-sky-500/15" />
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">Hoặc tải tệp trực tiếp (PDF, Word, Ảnh ≤ 3MB)</label>
                    <input type="file" id="matFileInp" accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.png,.jpg,.jpeg,.txt" class="w-full px-2.5 py-2 rounded-xl border border-dashed border-sky-300 dark:border-slate-600 bg-sky-50/40 dark:bg-slate-800 text-xs" />
                  </div>
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">Mô tả nội dung chính</label>
                  <textarea id="matDescInp" rows="2" placeholder="Ghi chú phạm vi kiến thức, chương/chuyên đề trọng tâm trong tài liệu..." class="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs outline-none focus:border-sky-500 focus:ring-4 focus:ring-sky-500/15"></textarea>
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">Nội dung đọc trực tiếp ngay trên trang <span class="font-normal text-slate-400">(tùy chọn — dùng cho đề cương, công thức, ghi chú nhanh)</span></label>
                  <textarea id="matContentInp" rows="3" placeholder="Nhập hoặc dán tóm tắt kiến thức, công thức, hướng dẫn ôn tập để học sinh đọc ngay trong cửa sổ nổi..." class="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs outline-none focus:border-sky-500 focus:ring-4 focus:ring-sky-500/15"></textarea>
                </div>
                <div class="flex justify-end gap-2 pt-1">
                  <button type="button" id="cancelAddMaterialBtn" class="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">Huỷ</button>
                  <button type="submit" class="px-5 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-sky-700 hover:brightness-105 text-white text-xs font-extrabold shadow-sm">Đăng lên thư viện</button>
                </div>
              </form>
            ` : ''}

            <!-- Materials Grid or Clean Empty State -->
            ${filteredMats.length === 0 ? `
              <div class="glass-panel rounded-3xl p-10 text-center border border-sky-100 dark:border-slate-800 space-y-3">
                <div class="w-14 h-14 mx-auto rounded-2xl bg-sky-50 dark:bg-sky-950/60 border border-sky-100 dark:border-sky-800 text-sky-600 dark:text-sky-300 flex items-center justify-center">
                  <svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"/></svg>
                </div>
                <h3 class="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">${curCat === 'saved' ? 'Bạn chưa lưu tài liệu nào trong mục này' : 'Chưa có tài liệu phù hợp với bộ lọc hiện tại'}</h3>
                <p class="text-xs text-slate-600 dark:text-slate-300 max-w-md mx-auto">${curCat !== 'all' ? 'Hãy chuyển về mục <strong>Tất cả</strong> để xem toàn bộ học liệu hiện có.' : 'Giáo viên và Quản trị viên có thể bấm <strong>Đăng tài liệu mới</strong> để bổ sung đề cương PDF, sơ đồ tư duy hoặc link Google Drive.'}</p>
                ${curCat !== 'all' ? '<button type="button" data-mat-cat="all" class="mat-cat-btn px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold">Xem tất cả tài liệu</button>' : ''}
              </div>
            ` : `
              <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                ${filteredMats.map(m => {
                  const fmt = getMaterialFormatMeta(m);
                  const linkUrl = safeExternalUrl(m.url);
                  const hasFile = Boolean(m.fileData && m.fileName);
                  const isSaved = savedIds.includes(m.id);
                  const canDel = !m.isOfficial && state.user && (state.user.role === 'admin' || (state.user.role === 'teacher' && m.authorId === state.user.id));
                  const subjBadge = m.subject === 'all' ? 'Tất cả môn' : subjectName(m.subject);
                  return `
                    <article class="group glass-panel rounded-2xl p-5 border border-slate-200/90 dark:border-slate-800 hover:border-sky-400 dark:hover:border-sky-600 hover:shadow-lg hover:shadow-sky-500/5 transition-all flex flex-col justify-between gap-4">
                      <div class="space-y-3">
                        <div class="flex items-start justify-between gap-3">
                          <div class="flex items-center gap-3 min-w-0">
                            <div class="w-11 h-11 rounded-2xl border ${fmt.bg} flex items-center justify-center shrink-0 shadow-xs">
                              ${fmt.icon}
                            </div>
                            <div class="min-w-0">
                              <div class="flex flex-wrap items-center gap-1.5">
                                <span class="px-2 py-0.5 rounded-md bg-sky-600 text-white text-[10px] font-extrabold tracking-wide">${esc(subjBadge)}</span>
                                <span class="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800 text-[10px] font-bold">${esc(m.category || 'Tài liệu')}</span>
                                <span class="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-bold">${fmt.tag}</span>
                              </div>
                              <div class="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1 truncate">
                                ${m.isOfficial ? '<svg class="w-3.5 h-3.5 text-sky-600 shrink-0" fill="currentColor" viewBox="0 0 20 20"><path fill-rule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clip-rule="evenodd"/></svg>' : ''}
                                <span class="truncate">${esc(m.author || 'DKSCHOOL')} · ${esc(m.createdAt || '')}</span>
                              </div>
                            </div>
                          </div>
                          <div class="flex items-center gap-1 shrink-0">
                            <button type="button" data-save-material="${esc(m.id)}" title="${isSaved ? 'Bỏ lưu tài liệu' : 'Lưu tài liệu'}" class="save-material-btn w-8 h-8 rounded-xl border ${isSaved ? 'bg-sky-50 dark:bg-sky-950/60 border-sky-300 text-sky-600' : 'border-slate-200 dark:border-slate-700 text-slate-400 hover:text-sky-600 hover:border-sky-300'} flex items-center justify-center text-sm font-bold transition-colors">${isSaved ? '★' : '☆'}</button>
                            ${canDel ? `<button type="button" data-del-material="${esc(m.id)}" title="Xóa tài liệu" class="del-material-btn w-8 h-8 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600 hover:border-rose-300 flex items-center justify-center text-xs font-bold transition-colors">✕</button>` : ''}
                          </div>
                        </div>

                        <div>
                          <h3 class="font-extrabold text-sm sm:text-[15px] text-slate-900 dark:text-white leading-snug">
                            <button type="button" data-view-material="${esc(m.id)}" class="view-material-btn text-left group-hover:text-sky-700 dark:group-hover:text-sky-400 transition-colors">${esc(m.title)}</button>
                          </h3>
                          ${m.description ? `<p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mt-1.5 line-clamp-2">${esc(m.description)}</p>` : ''}
                        </div>
                      </div>

                      <div class="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                        <button type="button" data-view-material="${esc(m.id)}" class="view-material-btn flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-sky-700 hover:brightness-105 text-white text-xs font-extrabold shadow-sm transition-all">
                          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.1" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
                          <span>Xem trực tiếp</span>
                        </button>
                        ${hasFile ? `
                          <a href="${m.fileData}" download="${esc(m.fileName)}" title="Tải tệp về máy" class="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-bold transition-colors shrink-0">
                            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>
                            <span>Tải về</span>
                          </a>
                        ` : ''}
                        ${linkUrl ? `
                          <a href="${esc(linkUrl)}" target="_blank" rel="noopener noreferrer" title="Mở trong tab mới" class="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 hover:text-sky-700 border border-slate-200 dark:border-slate-700 transition-colors shrink-0">
                            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.1" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/></svg>
                          </a>
                        ` : ''}
                      </div>
                    </article>
                  `;
                }).join('')}
              </div>
            `}
          </div>
        `;
      }

      function bindReferenceMaterialsEvents(root) {
        root.querySelectorAll('.mat-cat-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            state.materialCategory = btn.dataset.matCat || 'all';
            renderDashboard(root);
          });
        });
        const toggleBtn = root.querySelector('#toggleAddMaterialBtn');
        if (toggleBtn) {
          toggleBtn.addEventListener('click', () => {
            state.showAddMaterialForm = !state.showAddMaterialForm;
            renderDashboard(root);
          });
        }
        const cancelBtn = root.querySelector('#cancelAddMaterialBtn');
        if (cancelBtn) {
          cancelBtn.addEventListener('click', () => {
            state.showAddMaterialForm = false;
            renderDashboard(root);
          });
        }
        const matTermSel = root.querySelector('#matTermInp');
        const matSubjSel = root.querySelector('#matSubjectInp');
        if (matTermSel && matSubjSel) {
          matTermSel.addEventListener('change', () => {
            const tVal = matTermSel.value || 'thpt';
            const subjs = getSubjectsForTerm(tVal, tVal === 'thpt' ? '12' : 'rieng', false);
            matSubjSel.innerHTML = '<option value="all">Chung tất cả các môn</option>' +
              subjs.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
          });
        }
        const form = root.querySelector('#addMaterialForm');
        if (form) {
          form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!canAccessTeacher()) return;
            const title = (form.querySelector('#matTitleInp').value || '').trim();
            const term = form.querySelector('#matTermInp').value || 'thpt';
            const subject = form.querySelector('#matSubjectInp').value || 'all';
            const category = form.querySelector('#matCategoryInp').value || 'Đề cương & Lý thuyết';
            const url = safeExternalUrl(form.querySelector('#matUrlInp').value || '');
            const description = (form.querySelector('#matDescInp').value || '').trim();
            const content = (form.querySelector('#matContentInp') ? form.querySelector('#matContentInp').value : '').trim();
            const fileEl = form.querySelector('#matFileInp');
            const file = fileEl && fileEl.files ? fileEl.files[0] : null;

            if (!title) { showToast('Vui lòng nhập tiêu đề tài liệu.', 'warn'); return; }
            if (!url && !file && !content) { showToast('Hãy nhập nội dung đọc trực tiếp, đường dẫn hoặc đính kèm ít nhất 1 tệp tài liệu.', 'warn'); return; }
            if (file && file.size > 3 * 1024 * 1024) { showToast('Tệp đính kèm cần nhỏ hơn 3MB (với tệp lớn, hãy dùng link Google Drive).', 'warn'); return; }

            let fileData = '';
            let fileName = '';
            if (file) {
              fileName = file.name;
              fileData = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = reject;
                reader.readAsDataURL(file);
              });
            }

            const newMat = {
              id: 'mat-' + Date.now(),
              term,
              subject,
              category,
              title,
              description,
              content,
              url,
              fileName,
              fileData,
              author: state.user ? state.user.name : 'Giáo viên',
              authorId: state.user ? state.user.id : '',
              createdTs: Date.now(),
              createdAt: new Date().toLocaleDateString('vi-VN')
            };

            state.materials = [newMat, ...(state.materials || [])];
            safeSet(STORAGE_KEYS.MATERIALS, state.materials);
            if (mysqlApi.ready) mysqlApi.post('/api/materials', newMat);
            if (cloud.ready && cloud.db && cloud.sdk) {
              try {
                await cloud.sdk.setDoc(cloud.sdk.doc(cloud.db, 'materials', newMat.id), newMat);
              } catch (err) {
                console.warn('Firestore material sync skipped:', err);
              }
            }
            state.showAddMaterialForm = false;
            state.materialCategory = 'all';
            showToast('Đã đăng tài liệu tham khảo mới vào thư viện!', 'success');
            renderDashboard(root);
          });
        }
        root.querySelectorAll('.view-material-btn').forEach(btn => {
          btn.addEventListener('click', () => openMaterialViewerModal(btn.dataset.viewMaterial));
        });
        root.querySelectorAll('.save-material-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            toggleSaveMaterial(btn.dataset.saveMaterial);
            renderDashboard(root);
          });
        });
        root.querySelectorAll('.del-material-btn').forEach(btn => {
          btn.addEventListener('click', async () => {
            const id = btn.dataset.delMaterial;
            if (!confirm('Xóa tài liệu tham khảo này?')) return;
            state.materials = (state.materials || []).filter(m => m.id !== id);
            safeSet(STORAGE_KEYS.MATERIALS, state.materials);
            if (mysqlApi.ready) mysqlApi.del('/api/materials/' + encodeURIComponent(id));
            if (cloud.ready && cloud.db && cloud.sdk) {
              try { await cloud.sdk.deleteDoc(cloud.sdk.doc(cloud.db, 'materials', id)); } catch (err) {}
            }
            showToast('Đã xóa tài liệu tham khảo.', 'info');
            renderDashboard(root);
          });
        });
      }


      function normalizeMeetingUrl(raw) {
        const s = String(raw || '').trim();
        if (!s) return '';
        if (/^(javascript|data|vbscript|file):/i.test(s)) return '';
        if (/^https?:\/\//i.test(s)) return s;
        if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(s)) return 'https://' + s;
        return '';
      }

      function detectMeetingPlatform(raw) {
        const url = normalizeMeetingUrl(raw);
        if (!url) return null;
        try {
          const u = new URL(url);
          const h = u.hostname.toLowerCase();
          if (h.includes('meet.google.com')) {
            return { id: 'meet', name: 'Google Meet', url: u.href, badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800', btnCls: 'bg-emerald-600 hover:bg-emerald-700' };
          }
          if (h.includes('zoom.us') || h.includes('zoom.com')) {
            return { id: 'zoom', name: 'Zoom', url: u.href, badgeCls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800', btnCls: 'bg-blue-600 hover:bg-blue-700' };
          }
          if (h.includes('discord.gg') || h.includes('discord.com') || h.includes('discordapp.com')) {
            return { id: 'discord', name: 'Discord', url: u.href, badgeCls: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800', btnCls: 'bg-indigo-600 hover:bg-indigo-700' };
          }
          if (h.includes('teams.microsoft.com') || h.includes('teams.live.com')) {
            return { id: 'teams', name: 'MS Teams', url: u.href, badgeCls: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800', btnCls: 'bg-violet-600 hover:bg-violet-700' };
          }
          return { id: 'web', name: h.replace(/^www\./, ''), url: u.href, badgeCls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800', btnCls: 'bg-sky-600 hover:bg-sky-700' };
        } catch {
          return null;
        }
      }

      function openSmartMeetingOrRoom(rawInput) {
        const val = String(rawInput || state.meetingLink || '').trim();
        if (!val) {
          showToast('Vui lòng dán đường dẫn phòng họp (Google Meet, Zoom hoặc Discord).', 'warn');
          return;
        }
        // Check if it's a DKSCHOOL room link (?room=...)
        const mRoom = val.match(/[?&]room=([A-Za-z0-9_-]+)/i);
        if (mRoom) {
          joinExamRoomByCode(mRoom[1]);
          return;
        }
        const detected = detectMeetingPlatform(val);
        if (detected) {
          showToast(`Đang mở phòng ${detected.name}...`, 'info');
          const opened = window.open(detected.url, '_blank', 'noopener,noreferrer');
          if (!opened) location.href = detected.url;
          return;
        }
        // Fallback: if user typed a short 4-10 char alphanumeric exam room code
        if (/^[A-Za-z0-9]{4,10}$/.test(val)) {
          joinExamRoomByCode(val);
          return;
        }
        showToast('Đường dẫn không hợp lệ. Hãy nhập đúng 1 link Google Meet, Zoom hoặc Discord (VD: https://meet.google.com/...).', 'error');
      }

      function joinExamRoomByCode(rawCode) {
        const code = String(rawCode || '').trim().toUpperCase();
        if (!code) { showToast('Vui lòng nhập mã phòng thi (VD: DA12A1).', 'warn'); return; }
        const room = (state.examRooms || []).find(r => String(r.code || '').toUpperCase() === code);
        if (!room) { showToast(`Không tìm thấy phòng thi mã "${code}".`, 'error'); return; }
        if (!room.active) { showToast(`Phòng thi "${room.title}" hiện đang đóng.`, 'warn'); return; }
        const now = Date.now();
        if (room.startAt && now < new Date(room.startAt).getTime()) {
          showToast(`Phòng thi chưa mở (bắt đầu lúc ${new Date(room.startAt).toLocaleString('vi-VN')}).`, 'warn');
          return;
        }
        if (room.endAt && now > new Date(room.endAt).getTime()) {
          showToast(`Phòng thi đã kết thúc lúc ${new Date(room.endAt).toLocaleString('vi-VN')}.`, 'warn');
          return;
        }
        if (!state.user) {
          showToast('Vui lòng đăng nhập tài khoản học sinh để vào phòng thi chính thức.', 'info');
          openAuthModal('login');
          return;
        }
        if (room.className && room.className !== 'ALL' && state.user.role === 'student') {
          const stuCls = String(state.user.className || '').trim().toUpperCase();
          if (stuCls && stuCls !== String(room.className).toUpperCase()) {
            showToast(`Phòng thi này chỉ dành cho lớp ${room.className}.`, 'error');
            return;
          }
        }
        if (room.maxAttempts > 0 && state.user.role === 'student') {
          const used = (state.history || []).filter(h => h.roomCode === code && h.userId === state.user.id).length;
          if (used >= room.maxAttempts) {
            showToast(`Bạn đã sử dụng hết ${room.maxAttempts} lượt làm bài của phòng thi ${code}.`, 'warn');
            return;
          }
        }
        const exam = getAllExams().find(e => e.id === room.examId);
        if (!exam) { showToast('Đề thi gắn với phòng này không còn tồn tại.', 'error'); return; }
        state.activeRoomCode = code;
        state.activeRoomTitle = room.title;
        startExam(exam, 'exam');
      }

      function computeResultVerifyCode(r) {
        if (!r || typeof sha256Hex !== 'function') return 'DKS-OK';
        const raw = `${r.userId || ''}|${r.examId || ''}|${Number(r.score10 || 0).toFixed(2)}|${r.submittedTs || ''}|dkschool_verify_v5`;
        return sha256Hex(raw).slice(0, 8).toUpperCase();
      }

      const PENDING_SHEET_QUEUE_KEY = 'dkschool_pending_sheet_sync_v1';

      function buildSheetPayload(record) {
        return {
          action: 'submit',
          id: record.id || ('sub-' + Date.now()),
          name: record.userName || (state.user && state.user.name) || 'Học sinh',
          email: record.userEmail || (state.user && state.user.email) || '',
          className: record.className || (state.user && state.user.className) || '12A1',
          examTitle: record.examTitle || '',
          roomCode: record.roomCode || 'Tự do',
          score10: Number(record.score10 || 0).toFixed(2),
          mode: record.mode === 'exam' ? 'Thi thật' : 'Tự luyện',
          tabSwitches: record.tabSwitches || 0,
          submittedAt: record.submittedAt || new Date().toLocaleString('vi-VN'),
          verifyCode: computeResultVerifyCode(record)
        };
      }

      async function sendPayloadToGoogleSheet(url, bodyObj) {
        await fetch(url, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(bodyObj)
        });
      }

      function pushResultToGoogleSheetWebhook(record) {
        const url = String(state.sheetWebhookUrl || '').trim();
        if (!url || !/^https:\/\/script\.google\.com\//i.test(url)) return;
        const bodyObj = buildSheetPayload(record);
        if (!navigator.onLine) {
          const q = safeGet(PENDING_SHEET_QUEUE_KEY, []);
          q.push(bodyObj);
          safeSet(PENDING_SHEET_QUEUE_KEY, q.slice(-50));
          showToast('Mạng đang yếu — bài nộp đã vào hàng chờ, sẽ tự đồng bộ lên Google Sheets khi có mạng!', 'info');
          return;
        }
        sendPayloadToGoogleSheet(url, bodyObj).catch(() => {
          const q = safeGet(PENDING_SHEET_QUEUE_KEY, []);
          q.push(bodyObj);
          safeSet(PENDING_SHEET_QUEUE_KEY, q.slice(-50));
        });
      }

      async function flushPendingSheetQueue() {
        const url = String(state.sheetWebhookUrl || '').trim();
        if (!url || !/^https:\/\/script\.google\.com\//i.test(url) || !navigator.onLine) return;
        const q = safeGet(PENDING_SHEET_QUEUE_KEY, []);
        if (!Array.isArray(q) || !q.length) return;
        const remain = [];
        for (const item of q) {
          try { await sendPayloadToGoogleSheet(url, item); } catch { remain.push(item); }
        }
        safeSet(PENDING_SHEET_QUEUE_KEY, remain);
        if (q.length > remain.length) {
          showToast(`Đã tự động đồng bộ ${q.length - remain.length} bài nộp chờ lên Google Sheets!`, 'success');
        }
      }

      async function testGoogleSheetConnection(rawUrl) {
        const url = String(rawUrl || state.sheetWebhookUrl || '').trim();
        if (!url || !/^https:\/\/script\.google\.com\//i.test(url)) {
          showToast('Vui lòng nhập đúng link Web App Google Apps Script (https://script.google.com/...).', 'warn');
          return;
        }
        showToast('Đang kiểm tra kết nối Google Sheets...', 'info');
        try {
          const sep = url.includes('?') ? '&' : '?';
          const res = await fetch(`${url}${sep}action=ping`, { cache: 'no-store' });
          const data = await res.json();
          if (data && data.ok) {
            showToast(`Đã kết nối thành công với "${data.sheetName || 'Google Sheets'}" (${data.totalSubmissions || 0} bài nộp).`, 'success');
            updateSyncStatusBadge();
          } else {
            showToast('Apps Script phản hồi lỗi. Hãy kiểm tra quyền truy cập "Bất kỳ ai (Anyone)".', 'error');
          }
        } catch {
          showToast('Không thể kiểm tra ping (có thể do trình duyệt chặn CORS hoặc sai URL /exec). Hãy kiểm tra lại bước Triển khai Web App.', 'warn');
        }
      }

      async function pullSubmissionsFromGoogleSheet(silent = false) {
        const url = String(state.sheetWebhookUrl || '').trim();
        if (!url || !/^https:\/\/script\.google\.com\//i.test(url)) {
          if (!silent) showToast('Chưa cấu hình link Google Sheets.', 'warn');
          return;
        }
        try {
          const sep = url.includes('?') ? '&' : '?';
          const res = await fetch(`${url}${sep}action=sync`, { cache: 'no-store' });
          const data = await res.json();
          if (!data || !data.ok) return;
          if (typeof data.meetingLink === 'string' && data.meetingLink && data.meetingLink !== state.meetingLink) {
            state.meetingLink = data.meetingLink;
            safeSet(STORAGE_KEYS.MEETING_LINK, state.meetingLink);
          }
          if (Array.isArray(data.submissions) && data.submissions.length) {
            const byId = new Map();
            (state.history || []).forEach(h => { if (h && h.id) byId.set(h.id, h); });
            let added = 0;
            data.submissions.forEach(s => {
              if (s && s.id && !byId.has(s.id)) { byId.set(s.id, s); added++; }
            });
            state.history = Array.from(byId.values()).sort((a, b) => (b.submittedTs || 0) - (a.submittedTs || 0));
            safeSet(STORAGE_KEYS.HISTORY, state.history.slice(0, 500));
            if (!silent) showToast(`Đã đồng bộ từ Google Sheets "${data.sheetName || ''}": +${added} bài mới (tổng ${data.totalSubmissions} bài)!`, 'success');
            render();
          } else if (!silent) {
            showToast(`Đã kết nối Google Sheets "${data.sheetName || ''}" (chưa có bài nộp mới).`, 'info');
          }
        } catch {
          if (!silent) showToast('Chưa tải được dữ liệu từ Sheets. Đảm bảo đã dùng mã google-sheets-webhook.gs v2.0 và chọn quyền Anyone.', 'warn');
        }
      }

      function copyVerifiedResultForZalo(r) {
        if (!r) return;
        const code = computeResultVerifyCode(r);
        const name = (state.user && state.user.name) || r.userName || 'Học sinh';
        const cls = (state.user && state.user.className) || r.className || '12A1';
        const title = (r.exam && r.exam.title) || r.examTitle || 'Đề thi DKSCHOOL';
        const txt = `[DKSCHOOL] ${name} (Lớp ${cls}) | ${title} | Điểm: ${Number(r.score10 || 0).toFixed(2)}/10 | Chế độ: ${r.mode === 'exam' ? 'Thi thật' : 'Tự luyện'} | Mã xác thực: ${code}`;
        if (navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {});
        showToast(`Đã sao chép phiếu điểm kèm mã xác thực ${code}.`, 'success');
      }

      function exportSchoolBackupJson() {
        const payload = {
          app: 'DKSCHOOL',
          version: '5.0',
          exportedAt: new Date().toISOString(),
          accounts: (state.accounts || []).map(a => { const c = { ...a }; delete c.phone; delete c.password; return c; }),
          classes: state.classes || [],
          examRooms: state.examRooms || [],
          customExams: state.customExams || [],
          materials: state.materials || [],
          history: state.history || [],
          forumPosts: state.forumPosts || [],
          announcement: state.announcement || null,
          meetingLink: state.meetingLink || ''
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const dateTag = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `DKSCHOOL-Backup-${dateTag}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        showToast('Đã xuất file sao lưu toàn bộ dữ liệu DKSCHOOL (.json)!', 'success');
      }

      function importSchoolBackupJson(file) {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const data = JSON.parse(String(reader.result || '{}'));
            if (!data || data.app !== 'DKSCHOOL' || !Array.isArray(data.accounts)) {
              showToast('File sao lưu không đúng định dạng DKSCHOOL (.json).', 'error');
              return;
            }
            openConfirm(
              'Khôi phục dữ liệu từ bản sao lưu?',
              `File sao lưu ngày ${String(data.exportedAt || '').slice(0, 10)} (${data.accounts.length} tài khoản, ${(data.history || []).length} bài nộp, ${(data.customExams || []).length} đề tự soạn). Dữ liệu hiện tại sẽ được cập nhật.`,
              () => {
                if (Array.isArray(data.accounts) && data.accounts.length) {
                  state.accounts = data.accounts.map(a => { const c = { ...a }; delete c.phone; delete c.password; return c; });
                  safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
                }
                if (Array.isArray(data.classes)) { state.classes = data.classes; safeSet(STORAGE_KEYS.CLASSES, state.classes); }
                if (Array.isArray(data.examRooms)) { state.examRooms = data.examRooms; safeSet(STORAGE_KEYS.ROOMS, state.examRooms); }
                if (Array.isArray(data.customExams)) { state.customExams = data.customExams; safeSet(STORAGE_KEYS.CUSTOM_EXAMS, state.customExams); }
                if (Array.isArray(data.materials)) { state.materials = data.materials; safeSet(STORAGE_KEYS.MATERIALS, state.materials); }
                if (Array.isArray(data.history)) { state.history = data.history; safeSet(STORAGE_KEYS.HISTORY, state.history); }
                if (Array.isArray(data.forumPosts)) { state.forumPosts = data.forumPosts; safeSet(STORAGE_KEYS.FORUM, state.forumPosts); }
                if (data.announcement !== undefined) { state.announcement = data.announcement; safeSet(STORAGE_KEYS.ANNOUNCEMENT, state.announcement); }
                if (typeof data.meetingLink === 'string') { state.meetingLink = data.meetingLink; safeSet(STORAGE_KEYS.MEETING_LINK, state.meetingLink); }
                showToast('Khôi phục toàn bộ dữ liệu DKSCHOOL thành công!', 'success');
                render();
              }
            );
          } catch {
            showToast('Không đọc được file sao lưu. Vui lòng kiểm tra lại file JSON.', 'error');
          }
        };
        reader.readAsText(file, 'utf-8');
      }

      function exportClassGradebookCsv(classFilter) {
        const subs = (state.history || []).filter(h => {
          if (!classFilter || classFilter === 'ALL') return true;
          const acc = (state.accounts || []).find(a => a.id === h.userId);
          return (h.className || (acc && acc.className) || '12A1') === classFilter;
        });
        if (!subs.length) { showToast('Chưa có bài nộp nào để xuất bảng điểm.', 'warn'); return; }
        const header = ['STT', 'Họ và tên', 'Email', 'Lớp', 'Đề thi', 'Mã phòng', 'Điểm (10)', 'Chế độ', 'Vi phạm', 'Thời gian nộp'];
        const rows = subs.map((h, i) => {
          const acc = (state.accounts || []).find(a => a.id === h.userId);
          const cls = h.className || (acc && acc.className) || '12A1';
          const vals = [
            i + 1,
            h.userName || (acc && acc.name) || 'Học sinh',
            h.userEmail || (acc && acc.email) || '',
            cls,
            h.examTitle || '',
            h.roomCode || 'Tự do',
            Number(h.score10 || 0).toFixed(2),
            h.mode === 'exam' ? 'Thi thật' : 'Tự luyện',
            h.tabSwitches || 0,
            h.submittedAt || ''
          ];
          return vals.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',');
        });
        const csv = '\uFEFF' + [header.join(','), ...rows].join('\r\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Bang-diem-DKSCHOOL-${classFilter || 'Tat-ca'}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`Đã xuất bảng điểm (${subs.length} bài nộp) chuẩn Excel!`, 'success');
      }

      function buildSchoolOpsSectionHtml() {
        const tab = state.schoolOpsTab || 'rooms';
        const rooms = state.examRooms || [];
        const classes = state.classes || [];
        const allExams = getAllExams();
        const subs = state.history || [];
        const clsFilter = state.analyticsClassFilter || 'ALL';
        const filteredSubs = subs.filter(h => {
          if (clsFilter === 'ALL') return true;
          const acc = (state.accounts || []).find(a => a.id === h.userId);
          return (h.className || (acc && acc.className) || '12A1') === clsFilter;
        });

        // Analytics calculation
        const nSub = filteredSubs.length;
        const avg10 = nSub ? (filteredSubs.reduce((a, b) => a + Number(b.score10 || 0), 0) / nSub) : 0;
        const passCnt = filteredSubs.filter(h => Number(h.score10 || 0) >= 5).length;
        const goodCnt = filteredSubs.filter(h => Number(h.score10 || 0) >= 8).length;
        const max10 = nSub ? Math.max(...filteredSubs.map(h => Number(h.score10 || 0))) : 0;
        const buckets = [
          { label: '< 3,0', cnt: filteredSubs.filter(h => h.score10 < 3).length, cls: 'bg-rose-500' },
          { label: '3,0 – 5,0', cnt: filteredSubs.filter(h => h.score10 >= 3 && h.score10 < 5).length, cls: 'bg-amber-500' },
          { label: '5,0 – 6,5', cnt: filteredSubs.filter(h => h.score10 >= 5 && h.score10 < 6.5).length, cls: 'bg-sky-400' },
          { label: '6,5 – 8,0', cnt: filteredSubs.filter(h => h.score10 >= 6.5 && h.score10 < 8).length, cls: 'bg-sky-600' },
          { label: '8,0 – 10', cnt: filteredSubs.filter(h => h.score10 >= 8).length, cls: 'bg-emerald-500' }
        ];
        const maxBucket = Math.max(1, ...buckets.map(b => b.cnt));

        // Top missed questions across filtered submissions
        const missMap = new Map();
        filteredSubs.forEach(h => {
          (h.breakdown || []).forEach(b => {
            if (!b.q || b.earned >= b.max) return;
            const key = b.q.id || b.q.text.slice(0, 60);
            const cur = missMap.get(key) || { text: b.q.text, exam: h.examTitle || '', count: 0 };
            cur.count += 1;
            missMap.set(key, cur);
          });
        });
        const topMissed = Array.from(missMap.values()).sort((a, b) => b.count - a.count).slice(0, 5);

        const tabBtnCls = (id) => tab === id
          ? 'bg-sky-600 text-white shadow-sm'
          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-700';

        return `
          <section class="glass-panel rounded-3xl p-4 sm:p-6 border border-sky-200/80 dark:border-slate-800 space-y-5">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div class="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-sky-700 dark:text-sky-400">
                  <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
                  <span>Hệ thống Giáo dục Trường THCS và THPT Đại An</span>
                </div>
                <h2 class="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">Quản lý phòng thi, lớp học và điểm số</h2>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <button type="button" data-school-tab="rooms" class="school-ops-tab px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${tabBtnCls('rooms')}">Phòng thi (${rooms.length})</button>
                <button type="button" data-school-tab="classes" class="school-ops-tab px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${tabBtnCls('classes')}">Lớp học (${classes.length})</button>
                <button type="button" data-school-tab="analytics" class="school-ops-tab px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${tabBtnCls('analytics')}">Phổ điểm (${subs.length})</button>
                <button type="button" data-school-tab="proctor" class="school-ops-tab px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${tabBtnCls('proctor')}">Giám sát thi (${proctorStudentsCache.length})</button>
                ${canAccessAdmin() ? `
                  <button type="button" id="btnBackupSchoolJson" title="Sao lưu toàn bộ dữ liệu trường học ra file JSON" class="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 transition-colors">Sao lưu</button>
                  <label class="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 transition-colors cursor-pointer">
                    Khôi phục<input type="file" id="inpRestoreSchoolJson" accept=".json,application/json" class="hidden" />
                  </label>
                ` : ''}
              </div>
            </div>

            ${tab === 'rooms' ? `
              <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <form id="createExamRoomForm" class="lg:col-span-5 p-4 rounded-2xl bg-sky-50/60 dark:bg-slate-800/60 border border-sky-100 dark:border-slate-700 space-y-3">
                  <h3 class="text-sm font-extrabold text-slate-900 dark:text-white">Tạo phòng thi mới</h3>
                  <div>
                    <label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Tên kỳ kiểm tra / phòng thi *</label>
                    <input type="text" id="roomTitleInput" required placeholder="VD: Kiểm tra 45 phút Tin học 12 – Lớp 12A1" class="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm" />
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Chọn đề thi *</label>
                    <select id="roomExamSelect" class="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm">
                      ${allExams.map(ex => `<option value="${esc(ex.id)}">${esc(ex.title)} (${ex.questionCount || (ex.questions || []).length} câu)</option>`).join('')}
                    </select>
                  </div>
                  <div class="grid grid-cols-2 gap-2.5">
                    <div>
                      <label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Áp dụng cho lớp</label>
                      <select id="roomClassSelect" class="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm">
                        <option value="ALL">Tất cả các lớp</option>
                        ${classes.map(c => `<option value="${esc(c.name)}">Lớp ${esc(c.name)}</option>`).join('')}
                      </select>
                    </div>
                    <div>
                      <label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Số lượt thi tối đa</label>
                      <select id="roomAttemptsSelect" class="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm">
                        <option value="1">1 lượt (Thi chính thức)</option>
                        <option value="2">2 lượt</option>
                        <option value="0">Không giới hạn (Ôn tập)</option>
                      </select>
                    </div>
                  </div>
                  <div class="grid grid-cols-2 gap-2.5">
                    <div>
                      <label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Mở từ (tùy chọn)</label>
                      <input type="datetime-local" id="roomStartInput" class="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                    </div>
                    <div>
                      <label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Đóng lúc (tùy chọn)</label>
                      <input type="datetime-local" id="roomEndInput" class="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
                    </div>
                  </div>
                  <button type="submit" class="w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors">Tạo phòng thi</button>
                </form>

                <div class="lg:col-span-7 space-y-2.5">
                  <div class="text-xs font-bold text-slate-500 dark:text-slate-400">Danh sách phòng thi đang quản lý (${rooms.length})</div>
                  ${rooms.length ? rooms.map(r => {
                    const ex = allExams.find(e => e.id === r.examId);
                    const subCnt = subs.filter(h => h.roomCode === r.code).length;
                    return `
                      <div class="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div class="min-w-0 space-y-1">
                          <div class="flex flex-wrap items-center gap-1.5">
                            <span class="px-2.5 py-0.5 rounded-lg bg-knavy text-white font-mono text-xs font-extrabold tracking-widest">${esc(r.code)}</span>
                            <span class="px-2 py-0.5 rounded-md text-[11px] font-bold ${r.active ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-slate-100 text-slate-500 dark:bg-slate-800'}">${r.active ? 'Đang mở' : 'Đã đóng'}</span>
                            <span class="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 text-[11px] font-bold">${r.className === 'ALL' ? 'Toàn trường' : 'Lớp ' + esc(r.className)}</span>
                            <span class="text-[11px] text-slate-500 font-mono">${r.maxAttempts > 0 ? r.maxAttempts + ' lượt' : 'Tự do'} · ${subCnt} bài nộp</span>
                          </div>
                          <div class="text-sm font-bold text-slate-900 dark:text-white truncate">${esc(r.title)}</div>
                          <div class="text-[11px] text-slate-500 truncate">Đề: ${esc(ex ? ex.title : r.examId)}</div>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                          <button type="button" data-copy-room="${esc(r.code)}" class="px-2.5 py-1.5 rounded-lg bg-sky-50 dark:bg-slate-800 text-sky-700 dark:text-sky-300 text-xs font-bold hover:bg-sky-100">Sao chép mã</button>
                          <button type="button" data-copy-room-link="${esc(r.code)}" class="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-100">Liên kết</button>
                          <button type="button" data-toggle-room="${esc(r.id)}" class="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800">${r.active ? 'Đóng' : 'Mở'}</button>
                          <button type="button" data-delete-room="${esc(r.id)}" class="px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 text-xs font-bold hover:bg-rose-50">Xóa</button>
                        </div>
                      </div>
                    `;
                  }).join('') : '<p class="text-xs text-slate-500 py-4">Chưa có phòng thi nào.</p>'}
                </div>
              </div>
            ` : ''}

            ${tab === 'classes' ? `
              <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div class="lg:col-span-5 space-y-4">
                  <form id="createClassForm" class="p-4 rounded-2xl bg-sky-50/60 dark:bg-slate-800/60 border border-sky-100 dark:border-slate-700 space-y-3">
                    <h3 class="text-sm font-extrabold text-slate-900 dark:text-white">Thêm lớp học mới</h3>
                    <div class="grid grid-cols-2 gap-2.5">
                      <input type="text" id="newClassNameInput" required placeholder="Tên lớp (VD: 12A4)" class="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm" />
                      <input type="text" id="newClassTeacherInput" placeholder="GV chủ nhiệm" class="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm" />
                    </div>
                    <button type="submit" class="w-full py-2 rounded-xl bg-knavy text-white text-xs font-bold hover:bg-slate-800">+ Thêm lớp học</button>
                  </form>

                  <div class="p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 space-y-2.5">
                    <h3 class="text-sm font-extrabold text-slate-900 dark:text-white">Nhập danh sách học sinh (CSV)</h3>
                    <p class="text-[11px] text-slate-500">Mỗi dòng 1 học sinh theo định dạng: <code class="font-mono">Họ tên,Email,Lớp,Mật khẩu</code></p>
                    <textarea id="bulkCsvStudentsInput" rows="4" placeholder="Nguyễn Văn An,an12a1@dkschool.edu.vn,12A1,123456&#10;Trần Thị Bình,binh12a1@dkschool.edu.vn,12A1,123456" class="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"></textarea>
                    <button type="button" id="btnImportBulkStudents" class="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Nhập danh sách học sinh</button>
                  </div>
                </div>

                <div class="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3 content-start">
                  ${classes.map(c => {
                    const stuCnt = (state.accounts || []).filter(a => a.role === 'student' && (a.className || '12A1') === c.name).length;
                    const clsSubs = subs.filter(h => {
                      const acc = (state.accounts || []).find(a => a.id === h.userId);
                      return (h.className || (acc && acc.className) || '12A1') === c.name;
                    }).length;
                    return `
                      <div class="p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/60 flex flex-col justify-between gap-3">
                        <div>
                          <div class="flex items-center justify-between">
                            <span class="text-base font-extrabold text-knavy dark:text-white">Lớp ${esc(c.name)}</span>
                            <span class="px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 text-[11px] font-mono font-bold">${stuCnt} HS</span>
                          </div>
                          <div class="text-xs text-slate-500 mt-1">GVCN: ${esc(c.homeroom || 'Chưa phân công')}</div>
                          <div class="text-[11px] text-slate-400 mt-0.5">Năm học ${esc(c.schoolYear || '2026–2027')} · ${clsSubs} lượt nộp bài</div>
                        </div>
                        <div class="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                          <button type="button" data-export-cls="${esc(c.name)}" class="text-xs font-bold text-sky-700 dark:text-sky-400 hover:underline">Xuất bảng điểm (.csv)</button>
                          <button type="button" data-del-cls="${esc(c.id)}" class="text-xs font-bold text-rose-600 hover:underline">Xóa lớp</button>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            ` : ''}

            ${tab === 'analytics' ? `
              <div class="space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-2.5">
                  <div class="flex items-center gap-2">
                    <label class="text-xs font-bold text-slate-600 dark:text-slate-300">Lọc theo lớp:</label>
                    <select id="analyticsClassSelect" class="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold">
                      <option value="ALL" ${clsFilter === 'ALL' ? 'selected' : ''}>Toàn trường</option>
                      ${classes.map(c => `<option value="${esc(c.name)}" ${clsFilter === c.name ? 'selected' : ''}>Lớp ${esc(c.name)}</option>`).join('')}
                    </select>
                  </div>
                  <button type="button" id="btnExportAnalyticsCsv" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm">Xuất bảng điểm (.csv)</button>
                </div>
                <div class="p-3.5 rounded-2xl bg-sky-50/70 dark:bg-slate-800/60 border border-sky-200/80 dark:border-slate-700 space-y-2.5">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="text-xs font-extrabold text-sky-900 dark:text-sky-300 flex items-center gap-1.5">
                      <span>Đồng bộ điểm với Google Sheets</span>
                      ${state.sheetWebhookUrl ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 text-[10px] font-bold">Đã kết nối</span>' : ''}
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5">
                      <button type="button" id="btnTestSheetWebhook" class="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-sky-400 text-[11px] font-bold">Kiểm tra kết nối</button>
                      <button type="button" id="btnPullSheetScores" class="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 text-[11px] font-bold">Tải điểm về</button>
                      <button type="button" id="btnCopyClassSheetLink" class="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 text-[11px] font-bold">Sao chép liên kết lớp</button>
                      <button type="button" id="btnCopyAppsScript" class="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-100 text-[11px] font-bold">Sao chép mã cài đặt</button>
                    </div>
                  </div>
                  <div class="flex flex-col sm:flex-row sm:items-center gap-2">
                    <input type="url" id="sheetWebhookUrlInput" value="${esc(state.sheetWebhookUrl || '')}" placeholder="Dán URL Web App Apps Script (https://script.google.com/macros/s/.../exec)" class="flex-1 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono" />
                    <button type="button" id="btnSaveSheetWebhook" class="h-9 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold shrink-0">Lưu kết nối</button>
                  </div>
                  <details class="text-[11px] text-slate-600 dark:text-slate-300 pt-1">
                    <summary class="cursor-pointer font-bold text-sky-700 dark:text-sky-400 hover:underline">Hướng dẫn kết nối Google Sheets (4 bước)</summary>
                    <ol class="list-decimal pl-5 mt-1.5 space-y-1 leading-relaxed">
                      <li>Tạo 1 bảng tính Google Sheets mới → chọn <strong>Tiện ích mở rộng (Extensions) → Apps Script</strong>.</li>
                      <li>Nhấn <strong>Sao chép mã cài đặt</strong> ở trên, dán thay toàn bộ mã mặc định rồi lưu lại (Ctrl+S).</li>
                      <li>Bấm <strong>Triển khai (Deploy) → Tùy chọn triển khai mới → Ứng dụng web</strong>, chọn quyền <strong>Bất kỳ ai (Anyone)</strong> → cấp quyền (nếu Google hiện cảnh báo, chọn <em>Nâng cao → Đi tới dự án → Cho phép</em>).</li>
                      <li>Sao chép đường dẫn kết thúc bằng <code class="font-mono">/exec</code> dán vào ô trên, nhấn <strong>Lưu kết nối</strong>, sau đó nhấn <strong>Sao chép liên kết lớp</strong> để gửi cho học sinh.</li>
                    </ol>
                  </details>
                </div>

                <div class="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700"><div class="text-[11px] text-slate-500">Tổng bài nộp</div><div class="text-lg font-mono font-extrabold text-slate-900 dark:text-white mt-0.5">${nSub}</div></div>
                  <div class="p-3 rounded-2xl bg-sky-50/70 dark:bg-sky-950/40 border border-sky-200/70 dark:border-sky-800"><div class="text-[11px] text-sky-700 dark:text-sky-300">Điểm trung bình</div><div class="text-lg font-mono font-extrabold text-sky-700 dark:text-sky-300 mt-0.5">${nSub ? avg10.toFixed(2) : '—'}</div></div>
                  <div class="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800"><div class="text-[11px] text-emerald-700 dark:text-emerald-300">Đạt (≥ 5,0)</div><div class="text-lg font-mono font-extrabold text-emerald-700 dark:text-emerald-300 mt-0.5">${nSub ? Math.round((passCnt / nSub) * 100) + '%' : '—'}</div></div>
                  <div class="p-3 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/70 dark:border-indigo-800"><div class="text-[11px] text-indigo-700 dark:text-indigo-300">Khá / Giỏi (≥ 8,0)</div><div class="text-lg font-mono font-extrabold text-indigo-700 dark:text-indigo-300 mt-0.5">${nSub ? Math.round((goodCnt / nSub) * 100) + '%' : '—'}</div></div>
                  <div class="p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800 col-span-2 sm:col-span-1"><div class="text-[11px] text-amber-800 dark:text-amber-300">Điểm cao nhất</div><div class="text-lg font-mono font-extrabold text-amber-800 dark:text-amber-300 mt-0.5">${nSub ? max10.toFixed(2) : '—'}</div></div>
                </div>

                <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div class="p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 space-y-2.5">
                    <h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">Phổ điểm (thang 10)</h3>
                    ${buckets.map(b => `
                      <div class="flex items-center gap-2.5 text-xs">
                        <span class="w-16 font-mono font-bold text-slate-600 dark:text-slate-300 shrink-0">${b.label}</span>
                        <div class="flex-1 h-5 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div class="h-full ${b.cls} rounded-lg transition-all" style="width:${Math.round((b.cnt / maxBucket) * 100)}%"></div>
                        </div>
                        <span class="w-8 text-right font-mono font-bold text-slate-800 dark:text-slate-200">${b.cnt}</span>
                      </div>
                    `).join('')}
                  </div>

                  <div class="p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 space-y-2.5">
                    <h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">Các câu hỏi có tỉ lệ sai cao</h3>
                    ${topMissed.length ? topMissed.map((m, idx) => `
                      <div class="p-2.5 rounded-xl bg-rose-50/50 dark:bg-rose-950/20 border border-rose-100 dark:border-rose-900/40 flex items-start justify-between gap-2 text-xs">
                        <div class="min-w-0">
                          <div class="font-semibold text-slate-800 dark:text-slate-200 line-clamp-2">${idx + 1}. ${esc(m.text)}</div>
                          <div class="text-[10px] text-slate-500 mt-0.5 truncate">${esc(m.exam)}</div>
                        </div>
                        <span class="px-2 py-0.5 rounded-full bg-rose-600 text-white font-mono text-[10px] font-bold shrink-0">${m.count} lỗi</span>
                      </div>
                    `).join('') : '<p class="text-xs text-slate-500 py-4">Chưa có dữ liệu câu sai. Khi học sinh nộp bài, hệ thống sẽ tự động tổng hợp các câu sai nhiều nhất tại đây.</p>'}
                  </div>
                </div>
              </div>
            ` : ''}

            ${tab === 'proctor' ? `
              <div class="space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div class="text-xs text-slate-700 dark:text-slate-200">
                    <div class="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                      <span class="relative flex h-2.5 w-2.5"><span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span><span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span></span>
                      <span>Giám sát phòng thi trực tuyến</span>
                    </div>
                    <p class="text-[11px] text-slate-500 mt-0.5">${mysqlApi.ready ? 'Đang kết nối máy chủ nhà trường. Tiến độ làm bài và cảnh báo rời màn hình được cập nhật tự động.' : 'Đang chạy ở chế độ lưu cục bộ. Tính năng giám sát thời gian thực cần kết nối máy chủ nhà trường.'}</p>
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    <button type="button" id="btnRefreshProctor" class="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold">Làm mới</button>
                    <button type="button" id="btnForceSubmitRoom" class="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold">Thu bài toàn phòng</button>
                  </div>
                </div>

                ${proctorStudentsCache.length ? `
                  <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    ${proctorStudentsCache.map(st => {
                      const pct = st.totalQ ? Math.round((st.answered / st.totalQ) * 100) : 0;
                      const stBadge = st.status === 'submitted'
                        ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-extrabold">Đã nộp' + (st.score10 !== null ? ' · ' + Number(st.score10).toFixed(2) + 'đ' : '') + '</span>'
                        : (st.online
                          ? '<span class="px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 text-[10px] font-extrabold">● Đang thi · Câu ' + st.currentQ + '</span>'
                          : '<span class="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 text-[10px] font-bold">Mất kết nối</span>');
                      const violBadge = st.tabSwitches > 0
                        ? `<span class="px-2 py-0.5 rounded-full ${st.tabSwitches >= 2 ? 'bg-rose-600 text-white' : 'bg-amber-100 text-amber-800'} text-[10px] font-extrabold">⚠ ${st.tabSwitches}/3 vi phạm</span>`
                        : '<span class="text-[10px] text-emerald-600 font-bold">✓ 0 vi phạm</span>';
                      return `
                        <div class="p-3.5 rounded-2xl border ${st.tabSwitches >= 2 ? 'border-rose-300 bg-rose-50/40 dark:border-rose-800 dark:bg-rose-950/20' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/60'} space-y-2">
                          <div class="flex items-start justify-between gap-2">
                            <div class="min-w-0">
                              <div class="text-sm font-extrabold text-slate-900 dark:text-white truncate">${esc(st.userName)}</div>
                              <div class="text-[11px] text-slate-500">Lớp ${esc(st.className)} ${st.roomCode ? '· Phòng ' + esc(st.roomCode) : ''}</div>
                            </div>
                            ${stBadge}
                          </div>
                          <div class="text-[11px] text-slate-600 dark:text-slate-300 truncate">${esc(st.examTitle)}</div>
                          <div class="space-y-1">
                            <div class="flex items-center justify-between text-[11px]">
                              <span class="font-mono font-bold text-slate-700 dark:text-slate-300">Tiến độ: ${st.answered}/${st.totalQ} câu (${pct}%)</span>
                              ${violBadge}
                            </div>
                            <div class="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div class="h-full bg-sky-500 rounded-full" style="width:${pct}%"></div>
                            </div>
                          </div>
                        </div>
                      `;
                    }).join('')}
                  </div>
                ` : '<div class="text-center py-8 text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-700 rounded-2xl">Hiện chưa có học sinh nào trong phòng thi. Nhấn <strong>Làm mới</strong> khi ca thi bắt đầu.</div>'}
              </div>
            ` : ''}
          </section>
        `;
      }

      function bindSchoolOpsListeners(root) {
        root.querySelectorAll('.school-ops-tab').forEach(btn => {
          btn.addEventListener('click', () => {
            state.schoolOpsTab = btn.dataset.schoolTab;
            if (state.schoolOpsTab === 'proctor' && mysqlApi.ready) {
              refreshLiveProctorData(true);
            }
            render();
          });
        });
        const refProcBtn = root.querySelector('#btnRefreshProctor');
        if (refProcBtn) refProcBtn.addEventListener('click', () => refreshLiveProctorData(false));
        const forceSubBtn = root.querySelector('#btnForceSubmitRoom');
        if (forceSubBtn) {
          forceSubBtn.addEventListener('click', () => {
            if (!mysqlApi.ready) {
              showToast('Tính năng thu bài toàn phòng yêu cầu kết nối máy chủ nhà trường.', 'info');
              return;
            }
            openConfirm('Thu bài toàn bộ học sinh đang thi?', 'Mọi học sinh đang làm bài trong phòng sẽ được tự động nộp bài ngay lập tức.', async () => {
              const r = await mysqlApi.post('/api/proctor/force-submit', { target: 'ALL' });
              if (r && r.ok) showToast('Đã phát lệnh Thu bài toàn phòng thành công!', 'success');
            });
          });
        }
        const roomForm = root.querySelector('#createExamRoomForm');
        if (roomForm) {
          roomForm.addEventListener('submit', e => {
            e.preventDefault();
            const title = (root.querySelector('#roomTitleInput').value || '').trim();
            const examId = root.querySelector('#roomExamSelect').value;
            const className = root.querySelector('#roomClassSelect').value || 'ALL';
            const maxAttempts = Number(root.querySelector('#roomAttemptsSelect').value || 1);
            const startAt = root.querySelector('#roomStartInput').value || '';
            const endAt = root.querySelector('#roomEndInput').value || '';
            if (!title || !examId) return;
            const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
            let code = '';
            for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
            state.examRooms.unshift({
              id: 'room-' + Date.now(),
              code,
              title,
              examId,
              className,
              maxAttempts,
              startAt,
              endAt,
              active: true,
              createdBy: state.user ? state.user.name : 'Giáo viên',
              createdAt: new Date().toLocaleDateString('vi-VN')
            });
            safeSet(STORAGE_KEYS.ROOMS, state.examRooms);
            showToast(`Đã tạo phòng thi mã ${code}!`, 'success');
            render();
          });
        }
        root.querySelectorAll('[data-copy-room-link]').forEach(btn => {
          btn.addEventListener('click', () => {
            const c = btn.dataset.copyRoomLink;
            const base = location.origin && location.origin !== 'null' ? (location.origin + location.pathname) : location.href.split('?')[0];
            const url = `${base}?room=${encodeURIComponent(c)}`;
            if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
            showToast(`Đã chép link vào thẳng phòng thi ${c}!`, 'success');
          });
        });
        root.querySelectorAll('[data-copy-room]').forEach(btn => {
          btn.addEventListener('click', () => {
            const c = btn.dataset.copyRoom;
            if (navigator.clipboard) navigator.clipboard.writeText(c).catch(() => {});
            showToast(`Đã chép mã phòng thi: ${c}`, 'success');
          });
        });
        root.querySelectorAll('[data-toggle-room]').forEach(btn => {
          btn.addEventListener('click', () => {
            const r = state.examRooms.find(x => x.id === btn.dataset.toggleRoom);
            if (r) { r.active = !r.active; safeSet(STORAGE_KEYS.ROOMS, state.examRooms); render(); }
          });
        });
        root.querySelectorAll('[data-delete-room]').forEach(btn => {
          btn.addEventListener('click', () => {
            state.examRooms = state.examRooms.filter(x => x.id !== btn.dataset.deleteRoom);
            safeSet(STORAGE_KEYS.ROOMS, state.examRooms);
            showToast('Đã xóa phòng thi.', 'info');
            render();
          });
        });
        const clsForm = root.querySelector('#createClassForm');
        if (clsForm) {
          clsForm.addEventListener('submit', e => {
            e.preventDefault();
            const name = (root.querySelector('#newClassNameInput').value || '').trim().toUpperCase();
            const homeroom = (root.querySelector('#newClassTeacherInput').value || '').trim();
            if (!name) return;
            if (state.classes.some(c => c.name.toUpperCase() === name)) {
              showToast(`Lớp ${name} đã tồn tại.`, 'warn'); return;
            }
            state.classes.push({ id: 'cls-' + Date.now(), name, grade: '12', homeroom, schoolYear: '2026–2027' });
            safeSet(STORAGE_KEYS.CLASSES, state.classes);
            showToast(`Đã thêm lớp ${name}!`, 'success');
            render();
          });
        }
        root.querySelectorAll('[data-del-cls]').forEach(btn => {
          btn.addEventListener('click', () => {
            state.classes = state.classes.filter(c => c.id !== btn.dataset.delCls);
            safeSet(STORAGE_KEYS.CLASSES, state.classes);
            render();
          });
        });
        root.querySelectorAll('[data-export-cls]').forEach(btn => {
          btn.addEventListener('click', () => exportClassGradebookCsv(btn.dataset.exportCls));
        });
        const bulkBtn = root.querySelector('#btnImportBulkStudents');
        if (bulkBtn) {
          bulkBtn.addEventListener('click', () => {
            const raw = (root.querySelector('#bulkCsvStudentsInput').value || '').trim();
            if (!raw) { showToast('Vui lòng dán danh sách CSV học sinh.', 'warn'); return; }
            const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
            let added = 0;
            lines.forEach((line, idx) => {
              const parts = line.split(',').map(p => p.trim());
              if (parts.length < 2) return;
              const [name, emailRaw, clsRaw, pwRaw] = parts;
              const email = String(emailRaw || '').toLowerCase();
              if (!email || !email.includes('@')) return;
              if (state.accounts.some(a => a.email.toLowerCase() === email)) return;
              const className = (clsRaw || '12A1').toUpperCase();
              const pw = pwRaw && pwRaw.length >= 6 ? pwRaw : 'dkschool2027';
              state.accounts.push({
                id: 'acc-stu-' + Date.now() + '-' + idx,
                name: name || email.split('@')[0],
                email,
                passwordHash: hashPassword(pw),
                role: 'student',
                position: 'Học sinh',
                grade: '12',
                className,
                combo: 'A01',
                province: 'Tỉnh Vĩnh Long',
                school: 'Trường THCS và THPT Đại An',
                active: true,
                createdAt: new Date().toLocaleDateString('vi-VN')
              });
              if (!state.classes.some(c => c.name.toUpperCase() === className)) {
                state.classes.push({ id: 'cls-' + Date.now() + '-' + idx, name: className, grade: '12', homeroom: '', schoolYear: '2026–2027' });
              }
              added++;
            });
            if (added > 0) {
              safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
              safeSet(STORAGE_KEYS.CLASSES, state.classes);
              showToast(`Đã nhập thành công ${added} tài khoản học sinh!`, 'success');
              render();
            } else {
              showToast('Không có tài khoản mới nào hợp lệ (hoặc email đã tồn tại).', 'warn');
            }
          });
        }
        const clsSel = root.querySelector('#analyticsClassSelect');
        if (clsSel) {
          clsSel.addEventListener('change', () => {
            state.analyticsClassFilter = clsSel.value;
            render();
          });
        }
        const expBtn = root.querySelector('#btnExportAnalyticsCsv');
        if (expBtn) {
          expBtn.addEventListener('click', () => exportClassGradebookCsv(state.analyticsClassFilter || 'ALL'));
        }
        const saveWhBtn = root.querySelector('#btnSaveSheetWebhook');
        if (saveWhBtn) {
          saveWhBtn.addEventListener('click', () => {
            const val = (root.querySelector('#sheetWebhookUrlInput')?.value || '').trim();
            if (val && !/^https:\/\/script\.google\.com\//i.test(val)) {
              showToast('Link phải là Web App của Google Apps Script (https://script.google.com/...).', 'warn');
              return;
            }
            state.sheetWebhookUrl = val;
            safeSet(STORAGE_KEYS.SHEET_WEBHOOK_URL, val);
            showToast(val ? 'Đã lưu kết nối gom điểm 2 chiều Google Sheets!' : 'Đã gỡ kết nối Google Sheets.', 'success');
            updateSyncStatusBadge();
            render();
          });
        }
        const testWhBtn = root.querySelector('#btnTestSheetWebhook');
        if (testWhBtn) testWhBtn.addEventListener('click', () => testGoogleSheetConnection(root.querySelector('#sheetWebhookUrlInput')?.value));
        const pullWhBtn = root.querySelector('#btnPullSheetScores');
        if (pullWhBtn) pullWhBtn.addEventListener('click', () => pullSubmissionsFromGoogleSheet(false));
        const copyGsBtn = root.querySelector('#btnCopyAppsScript');
        if (copyGsBtn) {
          copyGsBtn.addEventListener('click', async () => {
            try {
              const r = await fetch('./google-sheets-webhook.gs', { cache: 'no-store' });
              if (r.ok) {
                const code = await r.text();
                if (navigator.clipboard) await navigator.clipboard.writeText(code);
                showToast('Đã chép trọn bộ mã google-sheets-webhook.gs v2.0! Dán vào Google Sheets → Apps Script là chạy ngay.', 'success');
                return;
              }
            } catch {}
            showToast('Hãy mở file google-sheets-webhook.gs trong gói ZIP để sao chép mã Apps Script.', 'info');
          });
        }
        const copyClassSheetBtn = root.querySelector('#btnCopyClassSheetLink');
        if (copyClassSheetBtn) {
          copyClassSheetBtn.addEventListener('click', () => {
            const url = (root.querySelector('#sheetWebhookUrlInput')?.value || state.sheetWebhookUrl || '').trim();
            if (!url || !/^https:\/\/script\.google\.com\//i.test(url)) {
              showToast('Hãy dán và lưu URL Google Sheets trước khi tạo link lớp.', 'warn');
              return;
            }
            const base = location.origin && location.origin !== 'null' ? (location.origin + location.pathname) : location.href.split('?')[0];
            const shareUrl = `${base}?sheet=${encodeURIComponent(url)}`;
            if (navigator.clipboard) navigator.clipboard.writeText(shareUrl).catch(() => {});
            showToast('Đã sao chép liên kết lớp kèm cấu hình Google Sheets.', 'success');
          });
        }
        const bkBtn = root.querySelector('#btnBackupSchoolJson');
        if (bkBtn) bkBtn.addEventListener('click', exportSchoolBackupJson);
        const rstInp = root.querySelector('#inpRestoreSchoolJson');
        if (rstInp) {
          rstInp.addEventListener('change', (e) => {
            const f = e.target.files && e.target.files[0];
            if (f) importSchoolBackupJson(f);
            e.target.value = '';
          });
        }
      }

      function renderDashboard(root) {
        if (!['12', 'rieng'].includes(state.filters.grade)) state.filters.grade = '12';
        const allowedDashTerms = getTermsForGrade(state.filters.grade).map(t => t.id);
        if (!allowedDashTerms.includes(state.filters.term)) {
          state.filters.term = state.filters.grade === '12' ? 'thpt' : allowedDashTerms[0];
          state.filters.subType = 'all';
        }
        const exams = getAllExams();
        const filtered = exams.filter(ex => {
          if (state.filters.grade !== 'all' && String(ex.grade) !== state.filters.grade) return false;
          if (state.filters.subject !== 'all' && ex.subject !== state.filters.subject) return false;
          if (state.filters.term !== 'all' && ex.term !== state.filters.term) return false;
          if (state.filters.term !== 'all' && state.filters.subType !== 'all' && ex.subType !== state.filters.subType) return false;
          if (state.filters.onlySaved && !state.bookmarks.includes(ex.id)) return false;
          if (state.filters.search.trim()) {
            const q = state.filters.search.trim().toLowerCase();
            if (!ex.title.toLowerCase().includes(q) && !subjectName(ex.subject).toLowerCase().includes(q)) return false;
          }
          return true;
        });

        const avgScore = state.history.length
          ? (Math.round((state.history.reduce((a, b) => a + b.score10, 0) / state.history.length) * 10) / 10).toFixed(1)
          : '—';

        const examsInGrade = state.filters.grade === 'all' ? exams : exams.filter(e => String(e.grade) === state.filters.grade);
        const countByGrade = (gid) => gid === 'all' ? exams.length : exams.filter(e => String(e.grade) === gid).length;
        const countBySubject = (sid) => sid === 'all' ? examsInGrade.length : examsInGrade.filter(e => e.subject === sid).length;
        const countByTerm = (tid) => {
          const base = state.filters.subject === 'all' ? examsInGrade : examsInGrade.filter(e => e.subject === state.filters.subject);
          return tid === 'all' ? base.length : base.filter(e => e.term === tid).length;
        };

        const subCats = state.filters.term !== 'all' ? SUB_CATS[state.filters.term] : [];

        root.innerHTML = `
          <div class="space-y-5 animate-fade">
            ${(() => {
              const saved = getValidExamAutosave();
              if (!saved) return '';
              return `
                <div class="rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
                  <div class="text-xs sm:text-sm text-amber-950 dark:text-amber-100">
                    <span class="inline-block px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-extrabold mr-1.5">Tự động lưu</span>
                    <strong>${esc(saved.exam ? saved.exam.title : (saved.examTitle || 'Đề thi'))}</strong> đang làm dở (${Object.keys(saved.answers || {}).length}/${saved.exam ? saved.exam.questions.length : (saved.questionCount || 0)} câu · còn ${formatTime(saved.secondsLeft)}).
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    <button type="button" id="resumeAutosaveExamBtn" class="px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-sm">Tiếp tục làm bài</button>
                    <button type="button" id="discardAutosaveExamBtn" class="px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40">Hủy bài đang làm</button>
                  </div>
                </div>
              `;
            })()}
            ${state.announcement && state.announcement.text && !state.announcementDismissed ? `
              <div class="rounded-2xl bg-sky-50 dark:bg-sky-950/70 border border-sky-200 dark:border-sky-800 px-4 py-3 flex items-start justify-between gap-3">
                <div class="flex items-start gap-2.5 text-xs sm:text-sm text-sky-950 dark:text-sky-100">
                  <span class="px-2 py-0.5 rounded-full bg-sky-600 text-white text-[10px] font-bold shrink-0 mt-0.5">Thông báo</span>
                  <div>
                    <p class="font-semibold leading-snug">${esc(state.announcement.text)}</p>
                    <p class="text-[11px] text-sky-800 dark:text-sky-300 mt-0.5">Đăng bởi Quản trị viên · ${esc(state.announcement.updatedAt || '')}</p>
                  </div>
                </div>
                <button type="button" id="dismissNoticeBtn" aria-label="Đóng thông báo" class="text-sky-700 dark:text-sky-300 hover:text-sky-950 text-xs font-bold shrink-0">✕</button>
              </div>
            ` : ''}
            <!-- Flagship Balanced Workspace Header -->
            <section class="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4 lg:gap-5 items-stretch">
              <div class="lg:col-span-7 glass-panel rounded-2xl sm:rounded-3xl p-4 sm:p-5 lg:p-6 border border-sky-100/90 dark:border-slate-800 flex flex-col justify-between gap-3 sm:gap-4 relative overflow-hidden"><div class="pointer-events-none hidden lg:block absolute -top-20 -right-20 w-56 h-56 rounded-full bg-sky-200/35 dark:bg-sky-500/10 blur-3xl"></div>
                <div class="space-y-1.5">
                  <div class="inline-flex items-center gap-2 text-[11px] font-bold text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 px-3 py-1 rounded-full border border-sky-100 dark:border-sky-800">
                    <span class="w-1.5 h-1.5 rounded-full bg-sky-600"></span>
                    <span>Phòng thi trực tuyến Lớp 12 &amp; Kì thi riêng</span>
                  </div>
                  <h1 class="text-lg sm:text-2xl lg:text-[26px] font-extrabold tracking-tight text-slate-900 dark:text-white leading-snug pt-0.5">
                    ${state.user ? `Xin chào, ${esc(state.user.name)}` : 'Học Vững Kiến Thức - Chinh Phục Mọi Kì Thi'}
                  </h1>
                  <p class="hidden sm:block text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-xl">
                    Chọn khối lớp, kỳ thi và môn học trong mục lục bên dưới để bắt đầu làm bài và theo dõi tiến độ.
                  </p>
                </div>

                <div class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div class="flex flex-wrap items-center gap-2">
                    ${canAccessAdmin() ? `
                      <button type="button" id="heroOpenAdminBtn" class="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-700 text-white font-bold text-xs sm:text-sm hover:bg-slate-800 transition-colors">
                        Quản trị hệ thống
                      </button>
                    ` : ''}
                    ${canAccessTeacher() ? `
                      <button type="button" id="heroOpenTeacherBtn" class="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs sm:text-sm shadow-sm transition-colors">
                        + Soạn đề mới
                      </button>
                    ` : `
                      <button type="button" id="heroOpenMistakesBtn" class="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs sm:text-sm shadow-sm transition-colors">
                        Câu làm sai (${state.mistakes.length})
                      </button>
                      <button type="button" id="heroOpenToolsBtn" class="px-3.5 py-2 rounded-xl bg-sky-50 dark:bg-slate-800 border border-sky-200/80 dark:border-slate-700 text-sky-900 dark:text-sky-200 font-bold text-xs sm:text-sm hover:bg-sky-100 dark:hover:bg-slate-700 transition-colors">
                        Thông tin kỳ thi
                      </button>
                    `}
                  </div>

                  <div class="flex flex-wrap items-center gap-2 text-xs">
                    <span class="px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"><span class="text-slate-500 dark:text-slate-400">Đã làm:</span> <strong class="font-mono text-slate-900 dark:text-white">${state.history.length}</strong></span>
                    <span class="px-2.5 py-1.5 rounded-xl bg-sky-50/80 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800"><span class="text-slate-600 dark:text-slate-300">TB:</span> <strong class="font-mono text-sky-700 dark:text-sky-300">${avgScore}</strong></span>
                    ${state.user ? `<button type="button" id="heroMyResultsBtn" class="px-3 py-1.5 rounded-xl border border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-200 font-bold hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors">Kết quả của tôi</button>` : ''}
                  </div>
                </div>
              </div>

              <!-- Flagship Peace-Blue THPT 2027 Countdown Card -->
              <div class="lg:col-span-5 cd-card rounded-2xl sm:rounded-3xl p-4 sm:p-5 lg:p-6 text-white flex flex-col justify-between gap-2.5 sm:gap-3 relative overflow-hidden">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="relative flex h-2.5 w-2.5">
                      <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-kyellow opacity-75"></span>
                      <span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-kyellow"></span>
                    </span>
                    <span class="text-xs sm:text-sm font-extrabold tracking-wide">Tốt nghiệp THPT 2027</span>
                  </div>
                  <span class="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-white">10/06/2027</span>
                </div>

                <div id="thptCountdown" class="grid grid-cols-4 gap-2 text-center">
                  <div class="cd-tile rounded-xl py-2 sm:py-2.5 px-1">
                    <div class="text-lg sm:text-2xl font-mono font-extrabold leading-none tracking-tight text-white" data-cd="d">--</div>
                    <div class="text-[10px] font-semibold text-white/90 mt-1.5 uppercase tracking-wider">Ngày</div>
                  </div>
                  <div class="cd-tile rounded-xl py-2 sm:py-2.5 px-1">
                    <div class="text-lg sm:text-2xl font-mono font-extrabold leading-none tracking-tight text-white" data-cd="h">--</div>
                    <div class="text-[10px] font-semibold text-white/90 mt-1.5 uppercase tracking-wider">Giờ</div>
                  </div>
                  <div class="cd-tile rounded-xl py-2 sm:py-2.5 px-1">
                    <div class="text-lg sm:text-2xl font-mono font-extrabold leading-none tracking-tight text-white" data-cd="m">--</div>
                    <div class="text-[10px] font-semibold text-white/90 mt-1.5 uppercase tracking-wider">Phút</div>
                  </div>
                  <div class="cd-tile rounded-xl py-2 sm:py-2.5 px-1">
                    <div class="text-lg sm:text-2xl font-mono font-extrabold leading-none tracking-tight text-kyellow" data-cd="s">--</div>
                    <div class="text-[10px] font-semibold text-white/90 mt-1.5 uppercase tracking-wider">Giây</div>
                  </div>
                </div>

                <div class="space-y-1">
                  <div class="flex items-center justify-between text-[10px] text-white/95 font-medium">
                    <span>Tiến độ năm học 2026 – 2027</span>
                    <span id="thptProgressPct" class="font-mono font-bold text-white">--%</span>
                  </div>
                  <div class="w-full h-1.5 rounded-full bg-white/20 overflow-hidden">
                    <div id="thptProgressBar" class="h-full rounded-full bg-gradient-to-r from-kmint to-kyellow transition-all duration-500" style="width: 0%"></div>
                  </div>
                </div>
              </div>
            </section>

            <!-- SMART 1-LINK OFFICIAL SCHOOL MEETING ROOM (AUTO-DETECT MEET / ZOOM / DISCORD) -->
            ${(() => {
              const savedLink = String(state.meetingLink || '').trim();
              const info = detectMeetingPlatform(savedLink);
              const isStaff = canAccessAdmin() || canAccessTeacher();
              return `
                <section class="glass-panel rounded-2xl px-3.5 sm:px-4 py-2.5 sm:py-3 border border-sky-200/80 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                  <div class="flex items-center gap-2.5 min-w-0">
                    <span class="w-8 h-8 rounded-xl bg-knavy text-kyellow flex items-center justify-center shrink-0">
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg>
                    </span>
                    <div class="min-w-0">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span class="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white leading-tight">Phòng học và phòng thi trực tuyến</span>
                        <span id="detectedMeetingBadge" class="${info ? 'inline-flex' : 'hidden'} items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${info ? info.badgeCls : ''}">
                          <span class="w-1.5 h-1.5 rounded-full bg-current"></span>
                          <span>${info ? esc(info.name) : ''}</span>
                        </span>
                      </div>
                      <div class="text-[11px] text-slate-500 dark:text-slate-400 truncate">Nhập đường dẫn Google Meet, Zoom hoặc MS Teams do giáo viên cung cấp</div>
                    </div>
                  </div>
                  <form id="quickJoinRoomForm" class="flex items-center gap-1.5 sm:gap-2 shrink-0 w-full md:w-auto">
                    <input type="url" id="quickRoomCodeInput" value="${esc(savedLink)}" placeholder="https://meet.google.com/... | zoom.us | discord.gg" class="flex-1 md:w-64 lg:w-72 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 outline-none" />
                    ${isStaff ? `<button type="button" id="saveMeetingLinkBtn" title="Lưu đường dẫn cố định cho học sinh" class="h-9 px-2.5 sm:px-3 rounded-xl border border-sky-200 dark:border-slate-700 bg-sky-50 dark:bg-slate-800 hover:bg-sky-100 dark:hover:bg-slate-700 text-sky-800 dark:text-sky-300 text-xs font-bold whitespace-nowrap transition-colors">Lưu</button>` : ''}
                    <button type="submit" id="joinMeetingSubmitBtn" class="h-9 px-3.5 sm:px-4 rounded-xl ${info ? info.btnCls : 'bg-sky-600 hover:bg-sky-700'} text-white text-xs font-extrabold shadow-sm whitespace-nowrap transition-colors">Tham gia</button>
                  </form>
                </section>
              `;
            })()}

            <!-- CLEAN FULL-WIDTH UNIFIED FILTER BAR + CONTENT -->
            <div class="space-y-4">
              ${(() => {
                const isDefaultFilter = state.filters.subject === 'all' && state.filters.subType === 'all' && !state.filters.search.trim() && !state.filters.onlySaved;
                const resultCountText = state.filters.subType === 'tai-lieu'
                  ? getAllMaterials().filter(m => m.term === state.filters.term && (state.filters.subject === 'all' || m.subject === 'all' || m.subject === state.filters.subject)).length + ' tài liệu'
                  : filtered.length + ' đề';
                const allSubjs = getSubjectsForTerm(state.filters.term, state.filters.grade, true);
                const primarySubjs = allSubjs.filter(s => s.id === 'all' || countBySubject(s.id) > 0 || state.filters.subject === s.id);
                const emptySubjs = allSubjs.filter(s => s.id !== 'all' && countBySubject(s.id) === 0 && state.filters.subject !== s.id);
                const renderSubjBtn = (s, muted) => {
                  const active = state.filters.subject === s.id;
                  const cnt = countBySubject(s.id);
                  return `
                    <button type="button" data-subject="${s.id}" class="subject-btn shrink-0 whitespace-nowrap h-8 px-3 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 border ${
                      active
                        ? 'bg-sky-600 text-white border-sky-600 shadow-sm shadow-sky-600/20'
                        : (muted
                          ? 'bg-slate-50/70 dark:bg-slate-800/40 text-slate-400 dark:text-slate-500 border-slate-200/60 dark:border-slate-700/60 hover:text-slate-800 dark:hover:text-slate-200 hover:border-slate-300'
                          : 'bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 border-slate-200/90 dark:border-slate-700/80 hover:border-sky-400 hover:text-sky-700 dark:hover:text-sky-300')
                    }">
                      <span>${s.short}</span>
                      <span class="font-mono text-[10px] px-1.5 py-0.5 rounded-full leading-none ${active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'}">${cnt}</span>
                    </button>
                  `;
                };
                const countForSub = (subId) => exams.filter(ex => {
                  if (state.filters.grade !== 'all') {
                    if (state.filters.grade === 'rieng') { if (ex.grade !== 'rieng') return false; }
                    else if (ex.grade !== state.filters.grade) return false;
                  }
                  if (state.filters.term !== 'all' && ex.term !== state.filters.term) return false;
                  if (state.filters.subject !== 'all' && ex.subject !== state.filters.subject) return false;
                  if (subId !== 'all' && ex.subType !== subId) return false;
                  return true;
                }).length;
                const labelMap = {
                  'all': 'Tất cả',
                  'on-tap': 'Ôn tập',
                  'chinh-thuc': 'Kiểm tra',
                  'minh-hoa': state.filters.term === 'thpt' ? 'Đề thi thử NXB' : 'Đề minh họa',
                  'truong-so': 'Đề Trường & Sở',
                  'live': 'Thi thử trực tuyến',
                  'chuyen-de': 'Chuyên đề',
                  'luyen-de': 'Luyện đề',
                  'tai-lieu': 'Tài liệu tham khảo'
                };
                const bookSvg = '<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"/></svg>';
                return `
              <section class="glass-panel rounded-2xl sm:rounded-3xl p-3.5 sm:p-4 border border-sky-100/90 dark:border-slate-800 shadow-sm space-y-2.5">
                <!-- Row 1: Grade Switcher + Search + Saved + Reset + Count -->
                <div class="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                  <div class="inline-flex items-center p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200/70 dark:border-slate-700/80 self-start">
                    ${[
                      { id: '12', label: 'Lớp 12' },
                      { id: 'rieng', label: 'Các kì thi riêng' }
                    ].map(g => {
                      const active = state.filters.grade === g.id;
                      const gCnt = countByGrade(g.id);
                      return `
                        <button type="button" data-grade="${g.id}" class="grade-btn px-3 py-1.5 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-1.5 ${
                          active
                            ? 'bg-knavy text-white shadow-sm'
                            : (gCnt === 0 ? 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white')
                        }">
                          <span>${g.label}</span>
                          <span class="font-mono text-[10px] px-1.5 py-0.5 rounded-full leading-none ${active ? 'bg-white/15 text-sky-200' : 'bg-slate-200/70 dark:bg-slate-700/70 text-slate-500 dark:text-slate-400'}">${gCnt}</span>
                        </button>
                      `;
                    }).join('')}
                  </div>

                  <div class="flex items-center gap-2 flex-1 md:max-w-lg md:justify-end">
                    <div class="relative flex-1 min-w-0 max-w-xs">
                      <svg class="pointer-events-none w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
                      <input type="text" id="examSearchInput" value="${esc(state.filters.search)}" placeholder="${state.filters.subType === 'tai-lieu' ? 'Tìm tài liệu...' : 'Tìm kiếm đề thi...'}" class="w-full h-9 pl-8.5 pr-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/80 focus:bg-white dark:focus:bg-slate-900 text-xs sm:text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none transition-all" />
                    </div>
                    <button type="button" id="toggleSavedFilterBtn" class="h-9 px-2.5 sm:px-3 rounded-xl text-xs font-bold border transition-all shrink-0 inline-flex items-center gap-1 ${
                      state.filters.onlySaved
                        ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                        : 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 hover:border-sky-400 hover:text-sky-700'
                    }"><span>★</span><span class="hidden sm:inline">Đã lưu</span><span class="font-mono text-[11px] opacity-80">(${state.bookmarks.length})</span></button>
                    ${!isDefaultFilter ? `
                      <button type="button" id="quickResetFilterBtn" title="Đặt lại bộ lọc" class="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-500 dark:text-slate-300 hover:text-rose-600 hover:border-rose-300 text-xs font-bold shrink-0 transition-colors">Đặt lại</button>
                    ` : ''}
                    <span class="inline-flex items-center px-2.5 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200/70 dark:border-sky-800/70 text-xs font-mono font-extrabold text-sky-700 dark:text-sky-300 shrink-0 whitespace-nowrap">${resultCountText}</span>
                  </div>
                </div>

                <!-- Structured 3-Row Filter Grid (Single-line aligned labels) -->
                <div class="pt-2.5 border-t border-slate-100 dark:border-slate-800/90 space-y-2">
                  <!-- Kỳ thi -->
                  <div class="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3">
                    <span class="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-400 sm:w-20 shrink-0 whitespace-nowrap">Kỳ thi</span>
                    <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap pb-0.5 sm:pb-0 flex-1">
                      ${getTermsForGrade(state.filters.grade).map(t => {
                        const active = state.filters.term === t.id;
                        const cnt = countByTerm(t.id);
                        return `
                          <button type="button" data-term="${t.id}" class="term-btn shrink-0 whitespace-nowrap h-8 px-3 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 border ${
                            active
                              ? 'bg-sky-600 text-white border-sky-600 shadow-sm shadow-sky-600/20'
                              : (cnt === 0
                                ? 'bg-slate-50/70 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500 border-slate-200/60 dark:border-slate-800 hover:text-slate-700 dark:hover:text-slate-300 hover:border-slate-300'
                                : 'bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 border-slate-200/90 dark:border-slate-700/80 hover:border-sky-400 hover:text-sky-700 dark:hover:text-sky-300')
                          }">
                            <span>${t.label}</span>
                            <span class="font-mono text-[10px] px-1.5 py-0.5 rounded-full leading-none ${active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'}">${cnt}</span>
                          </button>
                        `;
                      }).join('')}
                    </div>
                  </div>

                  <!-- Môn học -->
                  <div class="flex flex-col sm:flex-row sm:items-start gap-1.5 sm:gap-3 pt-2 border-t border-slate-100/80 dark:border-slate-800/70">
                    <span class="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-400 sm:w-20 sm:pt-1.5 shrink-0 whitespace-nowrap">Môn học</span>
                    <div class="flex flex-wrap items-center gap-1.5 flex-1">
                      ${primarySubjs.map(s => renderSubjBtn(s, false)).join('')}
                      ${emptySubjs.length ? `
                        <details class="relative inline-block">
                          <summary class="list-none cursor-pointer h-8 px-2.5 rounded-xl text-xs font-semibold text-slate-400 dark:text-slate-400 hover:text-sky-700 dark:hover:text-sky-300 border border-dashed border-slate-300/80 dark:border-slate-700 hover:border-sky-400 inline-flex items-center gap-1 select-none transition-colors">
                            <span>Môn khác (${emptySubjs.length})</span>
                            <span class="text-[10px]">▾</span>
                          </summary>
                          <div class="mt-2 flex flex-wrap gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                            ${emptySubjs.map(s => renderSubjBtn(s, true)).join('')}
                          </div>
                        </details>
                      ` : ''}
                    </div>
                  </div>

                  <!-- Phân mục -->
                  ${subCats.length ? `
                    <div class="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 pt-2 border-t border-slate-100/80 dark:border-slate-800/70">
                      <span class="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-400 sm:w-20 shrink-0 whitespace-nowrap">Phân mục</span>
                      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap pb-0.5 sm:pb-0 flex-1">
                        ${subCats.map(sc => {
                          const isMat = sc.id === 'tai-lieu';
                          const cnt = isMat
                            ? getAllMaterials().filter(m => m.term === state.filters.term && (state.filters.subject === 'all' || m.subject === 'all' || m.subject === state.filters.subject)).length
                            : countForSub(sc.id);
                          const isAct = state.filters.subType === sc.id;
                          const label = labelMap[sc.id] || sc.label;
                          return `
                            <button type="button" data-subtype="${sc.id}" class="subtype-btn shrink-0 whitespace-nowrap h-8 px-3 rounded-xl border text-xs font-bold transition-all inline-flex items-center gap-1.5 ${
                              isAct
                                ? 'bg-sky-50 dark:bg-sky-950/80 text-sky-700 dark:text-sky-200 border-sky-400 dark:border-sky-600 shadow-xs'
                                : (cnt === 0
                                  ? 'bg-slate-50/70 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500 border-slate-200/60 dark:border-slate-800 hover:text-slate-700 dark:hover:text-slate-300 hover:border-slate-300'
                                  : 'bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 border-slate-200/90 dark:border-slate-700/80 hover:border-sky-400 hover:text-sky-700 dark:hover:text-sky-300')
                            }">${isMat ? bookSvg : ''}<span>${label}</span><span class="font-mono text-[10px] px-1.5 py-0.5 rounded-full leading-none ${isAct ? 'bg-sky-200/70 dark:bg-sky-900 text-sky-800 dark:text-sky-200 font-extrabold' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'}">${cnt}</span></button>
                          `;
                        }).join('')}
                      </div>
                    </div>
                  ` : ''}
                </div>
              </section>
                `;
              })()}

                <!-- Exam List or Reference Materials -->
                ${state.filters.subType === 'tai-lieu' ? buildReferenceMaterialsHtml() : (filtered.length === 0 ? `
                  <div class="glass-panel rounded-3xl p-8 sm:p-12 text-center border border-sky-100 dark:border-slate-800 space-y-3.5">
                    <div class="w-12 h-12 mx-auto rounded-2xl bg-sky-50 dark:bg-sky-950/60 border border-sky-100 dark:border-sky-800 text-sky-600 dark:text-sky-300 flex items-center justify-center">
                      <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
                    </div>
                    <h3 class="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                      ${exams.length === 0 ? 'Kho đề thi đang sẵn sàng đón bài kiểm tra đầu tiên' : 'Chưa có bài kiểm tra trong mục lục này'}
                    </h3>
                    <p class="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto leading-relaxed">
                      ${exams.length === 0
                        ? (canAccessTeacher()
                          ? 'Bấm nút bên dưới để vào mục Soạn đề và đăng bài kiểm tra đầu tiên cho học sinh.'
                          : 'Thầy cô sẽ sớm cập nhật bài kiểm tra tại đây. Trong lúc chờ, bạn có thể xem thông tin các kỳ thi hoặc trao đổi ở Diễn đàn chung.')
                        : 'Hãy chọn khối lớp, kỳ thi hoặc môn học khác ở thanh bộ lọc phía trên.'}
                    </p>
                    <div class="pt-1 flex flex-wrap justify-center gap-2.5">
                      ${canAccessTeacher() ? `
                        <button type="button" id="emptyCreateExamBtn" class="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors">
                          + Tạo bài kiểm tra đầu tiên
                        </button>
                      ` : `
                        <button type="button" id="emptyGoInfoBtn" class="px-4 py-2 rounded-xl bg-sky-50 dark:bg-slate-800 border border-sky-200 dark:border-slate-700 text-sky-900 dark:text-sky-200 text-xs sm:text-sm font-bold hover:bg-sky-100 transition-colors">
                          Xem Thông tin kỳ thi
                        </button>
                        <button type="button" id="emptyGoForumBtn" class="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">
                          Vào Diễn đàn chung
                        </button>
                      `}
                      ${exams.length > 0 ? `
                        <button type="button" id="resetFiltersBtn" class="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800">
                          Xem tất cả đề
                        </button>
                      ` : ''}
                    </div>
                  </div>
                ` : `
                  <div class="space-y-5">
                    ${(() => {
                      const _groups = [];
                      const _gMap = new Map();
                      const _resolveSeries = (ex) => {
                        if (ex.series) return ex.series;
                        const sName = subjectName(ex.subject);
                        if (ex.isCustom || ex.createdBy) return `Đề giáo viên biên soạn · ${sName}`;
                        return `${sName} · ${ex.term || ''}`;
                      };
                      filtered.forEach(ex => {
                        const gName = _resolveSeries(ex);
                        if (!_gMap.has(gName)) {
                          const gObj = { name: gName, items: [] };
                          _gMap.set(gName, gObj);
                          _groups.push(gObj);
                        }
                        _gMap.get(gName).items.push(ex);
                      });
                      const _renderCard = (ex) => {
                      const isSaved = state.bookmarks.includes(ex.id);
                      const parts = getExamPartSummary(ex);
                      const prevAttempt = state.history.find(h => h.examId === ex.id && (!state.user || !h.userId || h.userId === state.user.id));
                      return `
                      <article class="bg-white dark:bg-slate-900 rounded-[24px] p-4 sm:p-5 border border-sky-100/90 dark:border-slate-800 shadow-sm hover:shadow-lg hover:shadow-sky-900/5 hover:border-sky-300 dark:hover:border-sky-700 lg:hover:-translate-y-0.5 transition-all duration-200 flex flex-col justify-between gap-4">
                        <div class="flex items-start gap-3.5">
                          <div class="w-12 h-12 rounded-2xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                            <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
                          </div>
                          <div class="min-w-0 flex-1 space-y-2">
                            <div class="flex items-start justify-between gap-2">
                              <h3 class="font-extrabold text-[15px] sm:text-base text-slate-900 dark:text-white leading-snug">${esc(ex.title)}</h3>
                              <div class="flex items-center gap-1.5 shrink-0 mt-0.5">
                                <button type="button" data-switch-code-exam="${ex.id}" title="Đổi mã đề (101–104) để thi hoặc in PDF" class="switch-code-exam-btn px-2 py-0.5 rounded-lg text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition-colors">Đổi mã đề</button>
                                ${(canAccessAdmin() || canAccessTeacher()) ? `<button type="button" data-multi-print-exam="${ex.id}" title="Xuất & in trộn 4 mã đề A4 (101–104) kèm bảng đáp án" class="multi-print-exam-btn px-2 py-0.5 rounded-lg text-[11px] font-bold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors">Trộn 4 mã đề</button>` : ''}
                                <button type="button" data-share-exam="${ex.id}" title="Sao chép link trực tiếp vào đề này" class="share-exam-btn px-2 py-0.5 rounded-lg text-[11px] font-bold bg-sky-50 dark:bg-slate-800 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-slate-700 transition-colors">Chia sẻ</button>
                                <button type="button" data-bookmark="${ex.id}" title="Lưu đề thi" class="bookmark-btn text-base leading-none ${isSaved ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'}">${isSaved ? '★' : '☆'}</button>
                              </div>
                            </div>
                            <div class="flex flex-wrap items-center gap-2 text-xs sm:text-[13px] text-slate-500 dark:text-slate-400">
                              <span class="inline-flex items-center gap-1.5 font-medium">
                                <svg class="w-4 h-4 text-slate-400" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                                ${ex.questionCount || (ex.questions || []).length} câu · ${parts.length} phần · ${ex.duration} phút
                              </span>
                              ${(() => {
                                if (!prevAttempt) {
                                  return '<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"><span class="w-1.5 h-1.5 rounded-full bg-slate-400"></span>Chưa làm</span>';
                                }
                                if (prevAttempt.hasEssayPending && !prevAttempt.essayGraded) {
                                  return '<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300"><span class="w-1.5 h-1.5 rounded-full bg-amber-500"></span>Chờ GV chấm</span>';
                                }
                                const scoreDisp = prevAttempt.scaleMax && prevAttempt.scaleMax !== 10
                                  ? `${prevAttempt.scaleMax === 1200 ? Math.round(prevAttempt.scaledScore || 0) : Number(prevAttempt.scaledScore || 0).toFixed(1)}/${prevAttempt.scaleMax}đ`
                                  : `${Number(prevAttempt.score10 || 0).toFixed(1)}đ`;
                                return `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>Đã làm (${scoreDisp})</span>`;
                              })()}
                            </div>
                          </div>
                        </div>

                        <div class="space-y-2">
                          <button type="button" data-start-exam="${ex.id}" data-mode="exam" class="start-exam-btn w-full py-2.5 px-5 rounded-2xl bg-gradient-to-r from-sky-600 via-sky-600 to-blue-600 hover:from-sky-500 hover:to-blue-600 text-white text-sm font-extrabold shadow-md shadow-sky-600/25 hover:shadow-lg hover:shadow-sky-600/30 inline-flex items-center justify-center gap-2 transition-all">
                            <span>Vào thi</span>
                            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.3" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"/><path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                          </button>
                          <button type="button" data-word-exam="${ex.id}" class="word-exam-card-btn w-full py-1.5 px-3 rounded-xl border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/70 dark:bg-indigo-950/30 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors">
                            <span>Tải đề Word (.docx)</span>
                          </button>
                          ${canDeleteExam(ex) ? `
                            <button type="button" data-del-exam="${ex.id}" class="del-exam-card-btn w-full py-1.5 px-3 rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-kcoral hover:bg-rose-100 dark:hover:bg-rose-900/50 text-xs font-bold transition-colors">
                              ${state.user && state.user.role === 'admin' ? 'Xóa bài kiểm tra (Admin)' : 'Xóa bài kiểm tra của tôi'}
                            </button>
                          ` : ''}
                        </div>
                      </article>`;
                      };
                      return _groups.map((grp, gIdx) => `
                        <details${state.filters.search.trim() ? ' open' : ''} class="group/sec rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 hover:border-sky-300/80 dark:hover:border-sky-700/80 transition-colors p-3.5 sm:p-4">
                          <summary class="list-none cursor-pointer select-none flex items-center justify-between gap-3 group-open/sec:pb-3 group-open/sec:border-b group-open/sec:border-slate-200/70 dark:group-open/sec:border-slate-800/80 group-open/sec:mb-3.5 [&::-webkit-details-marker]:hidden">
                            <div class="flex items-center gap-2.5 min-w-0">
                              <span class="w-1.5 h-5 rounded-full bg-sky-600 shrink-0"></span>
                              <h2 class="font-extrabold text-sm sm:text-[15px] text-slate-900 dark:text-white truncate">${esc(grp.name)}</h2>
                              <span class="px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950/80 text-sky-800 dark:text-sky-300 font-mono text-[11px] font-bold shrink-0">${grp.items.length} đề</span>
                            </div>
                            <span class="text-xs font-semibold text-slate-400 group-open/sec:rotate-180 transition-transform duration-200 shrink-0" aria-hidden="true">▾</span>
                          </summary>
                          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                            ${grp.items.map(_renderCard).join('')}
                          </div>
                        </details>
                      `).join('');
                    })()}
                  </div>
                `)}
            </div>
          </div>
        `;

        // Attach Listeners
        const bindClick = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
        bindClick('resumeAutosaveExamBtn', () => resumeAutosavedExam());
        bindClick('discardAutosaveExamBtn', () => { clearExamAutosave(); showToast('Đã xóa bản lưu bài làm dở.', 'info'); render(); });
        bindClick('dismissNoticeBtn', () => { state.announcementDismissed = true; render(); });
        bindClick('heroOpenTeacherBtn', () => navigate('teacher'));
        bindClick('heroMyResultsBtn', () => navigate('myresults'));
        bindClick('heroOpenAdminBtn', () => navigate('admin'));
        bindClick('heroOpenMistakesBtn', () => navigate('mistakes'));
        bindClick('heroOpenToolsBtn', () => navigate('tools'));
        bindClick('emptyCreateExamBtn', () => navigate('teacher'));
        bindClick('emptyGoInfoBtn', () => navigate('tools'));
        bindClick('emptyGoForumBtn', () => navigate('forum'));
        const resetAllFilters = () => {
          state.filters = { grade: '12', subject: 'all', term: 'ck1', subType: 'all', search: '', onlySaved: false };
          render();
        };
        bindClick('resetFiltersBtn', resetAllFilters);
        bindClick('quickResetFilterBtn', resetAllFilters);

        root.querySelectorAll('.grade-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            state.filters.grade = btn.dataset.grade;
            const validTermIds = getTermsForGrade(state.filters.grade).map(t => t.id);
            if (!validTermIds.includes(state.filters.term)) {
              state.filters.term = state.filters.grade === '12' ? 'thpt' : validTermIds[0];
              state.filters.subType = 'all';
            }
            const validSubjs = getSubjectsForTerm(state.filters.term, state.filters.grade, true).map(s => s.id);
            if (!validSubjs.includes(state.filters.subject)) state.filters.subject = 'all';
            render();
          });
        });

        root.querySelectorAll('.term-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            state.filters.term = btn.dataset.term;
            state.filters.subType = 'all';
            const validSubjs = getSubjectsForTerm(state.filters.term, state.filters.grade, true).map(s => s.id);
            if (!validSubjs.includes(state.filters.subject)) state.filters.subject = 'all';
            render();
          });
        });

        root.querySelectorAll('.subtype-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            state.filters.subType = btn.dataset.subtype;
            state.showAddMaterialForm = false;
            render();
          });
        });
        if (state.filters.subType === 'tai-lieu') {
          bindReferenceMaterialsEvents(root);
        }

        root.querySelectorAll('.subject-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            state.filters.subject = btn.dataset.subject;
            render();
          });
        });

        const quickRoomForm = document.getElementById('quickJoinRoomForm');
        const quickLinkInp = document.getElementById('quickRoomCodeInput');
        const badgeEl = document.getElementById('detectedMeetingBadge');
        const joinBtnEl = document.getElementById('joinMeetingSubmitBtn');
        const syncLivePlatformBadge = () => {
          if (!quickLinkInp || !badgeEl) return;
          const info = detectMeetingPlatform(quickLinkInp.value);
          if (info) {
            badgeEl.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${info.badgeCls}`;
            badgeEl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-current"></span><span>${esc(info.name)}</span>`;
            if (joinBtnEl) joinBtnEl.className = `h-9 px-3.5 sm:px-4 rounded-xl ${info.btnCls} text-white text-xs font-extrabold shadow-sm whitespace-nowrap transition-colors`;
          } else {
            badgeEl.className = 'hidden';
            if (joinBtnEl) joinBtnEl.className = 'h-9 px-3.5 sm:px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold shadow-sm whitespace-nowrap transition-colors';
          }
        };
        if (quickLinkInp) {
          quickLinkInp.addEventListener('input', syncLivePlatformBadge);
        }
        if (quickRoomForm) {
          quickRoomForm.addEventListener('submit', e => {
            e.preventDefault();
            openSmartMeetingOrRoom(quickLinkInp ? quickLinkInp.value : '');
          });
        }
        const saveMeetBtn = document.getElementById('saveMeetingLinkBtn');
        if (saveMeetBtn && quickLinkInp) {
          saveMeetBtn.addEventListener('click', () => {
            const raw = quickLinkInp.value.trim();
            if (!raw) {
              state.meetingLink = '';
              safeSet(STORAGE_KEYS.MEETING_LINK, '');
              syncLivePlatformBadge();
              showToast('Đã gỡ đường dẫn phòng họp cố định.', 'info');
              return;
            }
            const info = detectMeetingPlatform(raw);
            if (!info) {
              showToast('Vui lòng dán đúng 1 đường dẫn hợp lệ (Google Meet, Zoom hoặc Discord).', 'warn');
              return;
            }
            state.meetingLink = info.url;
            quickLinkInp.value = info.url;
            safeSet(STORAGE_KEYS.MEETING_LINK, info.url);
            syncLivePlatformBadge();
            if (state.sheetWebhookUrl && /^https:\/\/script\.google\.com\//i.test(state.sheetWebhookUrl)) {
              sendPayloadToGoogleSheet(state.sheetWebhookUrl, { action: 'config', meetingLink: info.url }).catch(() => {});
            }
            showToast(`Đã lưu phòng họp ${info.name} làm đường dẫn chính thức!`, 'success');
          });
        }
        const searchEl = document.getElementById('examSearchInput');
        if (searchEl) {
          searchEl.addEventListener('input', (e) => {
            state.filters.search = e.target.value;
            render();
            const again = document.getElementById('examSearchInput');
            if (again) {
              again.focus();
              again.setSelectionRange(again.value.length, again.value.length);
            }
          });
        }

        root.querySelectorAll('.start-exam-btn').forEach(btn => {
          btn.addEventListener('click', () => startExam(btn.dataset.startExam, btn.dataset.mode));
        });
        root.querySelectorAll('.word-exam-card-btn').forEach(btn => {
          btn.addEventListener('click', () => exportExamToWordDocx(btn.dataset.wordExam));
        });
        root.querySelectorAll('.del-exam-card-btn').forEach(btn => {
          btn.addEventListener('click', () => deleteExamById(btn.dataset.delExam));
        });
        root.querySelectorAll('.switch-code-exam-btn').forEach(btn => btn.addEventListener('click', () => {
          const id = btn.dataset.switchCodeExam;
          const randCode = String(101 + Math.floor(Math.random() * 899));
          printExamSheet(id, { initialCode: randCode });
        }));
        root.querySelectorAll('.multi-print-exam-btn').forEach(btn => btn.addEventListener('click', () => printMultiCodeExamSheets(btn.dataset.multiPrintExam, 4)));
        root.querySelectorAll('.share-exam-btn').forEach(btn => btn.addEventListener('click', () => {
          const eid = btn.dataset.shareExam;
          const base = location.origin && location.origin !== 'null' ? (location.origin + location.pathname) : location.href.split('?')[0];
          const url = `${base}?exam=${encodeURIComponent(eid)}`;
          if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
          showToast('Đã chép link vào thẳng đề thi! Bạn có thể dán gửi vào nhóm lớp.', 'success');
        }));
        root.querySelectorAll('.bookmark-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const id = btn.dataset.bookmark;
            if (state.bookmarks.includes(id)) state.bookmarks = state.bookmarks.filter(b => b !== id);
            else state.bookmarks.push(id);
            safeSet(STORAGE_KEYS.BOOKMARKS, state.bookmarks); syncCloudPersonalProgress();
            render();
          });
        });
        const savedFilterBtn = document.getElementById('toggleSavedFilterBtn');
        if (savedFilterBtn) {
          savedFilterBtn.addEventListener('click', () => {
            state.filters.onlySaved = !state.filters.onlySaved;
            render();
          });
        }

        startCountdownTimer();
      }

      function startCountdownTimer() {
        clearInterval(countdownInterval);
        const startYear = new Date('2026-09-05T07:30:00+07:00').getTime();
        const target = new Date('2027-06-10T07:30:00+07:00').getTime();
        function tick() {
          const box = document.getElementById('thptCountdown');
          if (!box) return;
          const now = Date.now();
          const diff = Math.max(0, target - now);
          box.querySelector('[data-cd="d"]').textContent = Math.floor(diff / 86400000);
          box.querySelector('[data-cd="h"]').textContent = String(Math.floor((diff % 86400000) / 3600000)).padStart(2, '0');
          box.querySelector('[data-cd="m"]').textContent = String(Math.floor((diff % 3600000) / 60000)).padStart(2, '0');
          box.querySelector('[data-cd="s"]').textContent = String(Math.floor((diff % 60000) / 1000)).padStart(2, '0');

          const pct = Math.min(100, Math.max(0, Math.round(((now - startYear) / (target - startYear)) * 100)));
          const bar = document.getElementById('thptProgressBar');
          const txt = document.getElementById('thptProgressPct');
          if (bar) bar.style.width = pct + '%';
          if (txt) txt.textContent = pct + '%';
        }
        tick();
        countdownInterval = setInterval(tick, 1000);
      }

      // =========================================================
      // 6. VIEW 2: SPLIT-SCREEN INTERACTIVE EXAM ROOM
      // =========================================================
      function isDocFullscreen() {
        return Boolean(document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement);
      }

      function requestExamFullscreen() {
        try {
          const el = document.documentElement;
          const req = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
          if (req) {
            const p = req.call(el);
            if (p && typeof p.then === 'function') {
              p.then(() => {
                if (state.examSession) state.examSession.fullscreenEntered = true;
              }).catch(() => {});
            } else if (state.examSession) {
              state.examSession.fullscreenEntered = true;
            }
          }
        } catch (e) {}
      }

      function exitExamFullscreen() {
        try {
          if (isDocFullscreen()) {
            const ex = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
            if (ex) {
              const p = ex.call(document);
              if (p && typeof p.catch === 'function') p.catch(() => {});
            }
          }
        } catch (e) {}
      }

      function showViolationModal(count, reason, actionText, nextText, isFinalZero) {
        const modal = document.getElementById('violationModal');
        if (!modal) return;
        const badge = document.getElementById('violationBadge');
        const iconBox = document.getElementById('violationIconBox');
        const title = document.getElementById('violationTitle');
        const reasonEl = document.getElementById('violationReasonText');
        const actionEl = document.getElementById('violationActionText');
        const nextEl = document.getElementById('violationNextText');
        const ackBtn = document.getElementById('violationAckBtn');

        if (count === 1) {
          badge.textContent = 'Cảnh cáo lần 1 / 3';
          badge.className = 'inline-block text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800';
          iconBox.className = 'w-11 h-11 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0';
          title.textContent = 'Cảnh cáo vi phạm quy chế phòng thi';
        } else if (count === 2) {
          badge.textContent = 'Vi phạm lần 2 / 3 · Trừ 50% điểm';
          badge.className = 'inline-block text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-orange-100 text-orange-800';
          iconBox.className = 'w-11 h-11 rounded-2xl bg-orange-100 text-orange-700 flex items-center justify-center shrink-0';
          title.textContent = 'Đã áp dụng trừ 50% tổng điểm';
        } else {
          badge.textContent = 'Vi phạm lần 3 / 3 · 0 điểm';
          badge.className = 'inline-block text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-rose-600 text-white';
          iconBox.className = 'w-11 h-11 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0';
          title.textContent = 'Hủy điểm bài thi & Tự động nộp bài';
        }

        reasonEl.textContent = reason;
        actionEl.textContent = actionText;
        nextEl.textContent = nextText;
        ackBtn.textContent = isFinalZero ? 'Đã hiểu · Xem biên bản kết quả' : 'Đã hiểu · Quay lại toàn màn hình';
        ackBtn.dataset.finalZero = isFinalZero ? '1' : '0';
        modal.classList.remove('hidden');
      }

      function recordExamViolation(reason) {
        const s = state.examSession;
        if (state.view !== 'exam' || !s || s.mode !== 'exam' || s.allowExitFullscreen || s.submitting) return;
        const now = Date.now();
        if (s.lastViolationAt && (now - s.lastViolationAt) < 1200) return;
        s.lastViolationAt = now;
        s.tabSwitches++;
        const count = s.tabSwitches;
        const timeStr = new Date().toLocaleTimeString('vi-VN');
        const penaltyLabel = count === 1
          ? 'Cảnh cáo lần 1 (chưa trừ điểm)'
          : (count === 2 ? 'Trừ 50% tổng điểm bài thi' : '0,0 điểm & tự động thu bài');
        s.violationLogs = s.violationLogs || [];
        s.violationLogs.push({ count, reason, time: timeStr, penaltyLabel });

        const badge = document.getElementById('tabSwitchCount');
        if (badge) badge.textContent = `${count}/3`;
        const pill = document.getElementById('violationStatusPill');
        if (pill) {
          pill.textContent = count === 1 ? 'Cảnh cáo (1/3)' : (count === 2 ? 'Trừ 50% điểm (2/3)' : '0 điểm (3/3)');
          pill.className = count === 1
            ? 'px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 font-bold text-[11px]'
            : 'px-2 py-0.5 rounded-md bg-rose-600 text-white font-bold text-[11px]';
        }

        if (count === 1) {
          showViolationModal(
            1,
            reason,
            'Mức xử lý: Cảnh cáo lần 1 (chưa bị trừ điểm).',
            'Lưu ý: Nếu tiếp tục thoát khỏi phòng thi lần thứ 2, bạn sẽ bị trừ 50% tổng điểm bài thi. Lần thứ 3 sẽ bị 0 điểm và tự động nộp bài.',
            false
          );
        } else if (count === 2) {
          showViolationModal(
            2,
            reason,
            'Mức xử lý: Vi phạm lần 2 — Trừ 50% tổng điểm bài thi khi chấm.',
            'Cảnh báo cuối cùng: Nếu thoát ra ngoài thêm 1 lần nữa (lần thứ 3), bài thi sẽ nhận 0,0 điểm và hệ thống sẽ tự động thu bài ngay lập tức.',
            false
          );
        } else {
          submitExam({ forcedZero: true });
          showViolationModal(
            3,
            reason,
            'Mức xử lý: Vi phạm lần 3 — Bài thi bị chấm 0,0 điểm và đã tự động nộp bài.',
            'Toàn bộ lý do và thời điểm các lần vi phạm đã được ghi nhận rõ trong Biên bản giám sát phòng thi ở màn hình kết quả.',
            true
          );
        }
      }

      let pendingExamLaunch = null;
      let pendingExamAfterLogin = null;

      function saveExamAutosave() {
        const s = state.examSession;
        if (!s || s.submitting || !s.exam) return;
        const isBuiltIn = DEFAULT_EXAMS.some(e => e.id === s.exam.id);
        const payload = {
          examId: s.exam.id,
          examTitle: s.exam.title,
          examCode: s.exam.code || 'GOC',
          questionCount: Array.isArray(s.exam.questions) ? s.exam.questions.length : (s.exam.questionCount || 0),
          exam: (isBuiltIn && !s.isMistakeDrill) ? null : s.exam,
          mode: s.mode,
          tinTrack: s.tinTrack || null,
          viewMode: s.viewMode || 'scroll',
          answers: s.answers,
          flags: s.flags,
          currentIndex: s.currentIndex,
          secondsLeft: s.secondsLeft,
          startedAt: s.startedAt,
          tabSwitches: s.tabSwitches || 0,
          violationLogs: s.violationLogs || [],
          isMistakeDrill: Boolean(s.isMistakeDrill),
          userId: state.user ? state.user.id : 'guest',
          savedAt: Date.now()
        };
        safeSet(STORAGE_KEYS.EXAM_AUTOSAVE, payload);
      }

      function clearExamAutosave() {
        try { localStorage.removeItem(STORAGE_KEYS.EXAM_AUTOSAVE); } catch (e) {}
      }

      function getValidExamAutosave() {
        const saved = safeGet(STORAGE_KEYS.EXAM_AUTOSAVE, null);
        if (!saved) return null;
        const hasInlineExam = saved.exam && Array.isArray(saved.exam.questions) && saved.exam.questions.length > 0;
        const hasRefExam = Boolean(saved.examId && getAllExams().some(e => e.id === saved.examId));
        if (!hasInlineExam && !hasRefExam) return null;
        if (Date.now() - (saved.savedAt || 0) > 6 * 3600 * 1000) { clearExamAutosave(); return null; }
        if (saved.secondsLeft <= 5 && saved.mode === 'exam') { clearExamAutosave(); return null; }
        if (state.user && saved.userId && saved.userId !== 'guest' && saved.userId !== state.user.id) return null;
        return saved;
      }

      function shuffleArray(arr) {
        const copy = [...arr];
        for (let i = copy.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
      }

      function getTfTrack(q) {
        if (!q || q.type !== 'tf') return '';
        if (q.tfGroup) return q.tfGroup;
        const txt = String(q.text || '');
        if (/Khoa học máy tính|\(CS\)/i.test(txt)) return 'cs';
        if (/Tin học ứng dụng|\(ICT\)/i.test(txt)) return 'ict';
        if (/Phần chung/i.test(txt)) return 'chung';
        return '';
      }

      function hasTinElectiveTracks(exam) {
        if (!exam || !Array.isArray(exam.questions)) return false;
        const tracks = new Set(exam.questions.filter(q => q.type === 'tf').map(q => getTfTrack(q)));
        return tracks.has('cs') && tracks.has('ict');
      }

      function isSkippedTrackQuestion(q, tinTrack) {
        if (!tinTrack || !q || q.type !== 'tf') return false;
        const tr = getTfTrack(q);
        return (tr === 'cs' || tr === 'ict') && tr !== tinTrack;
      }

      function tinTrackLabel(track) {
        if (track === 'cs') return 'Định hướng Khoa học máy tính (CS)';
        if (track === 'ict') return 'Định hướng Tin học ứng dụng (ICT)';
        return '';
      }

      function getExamAttemptCount(examId) {
        if (!examId) return 0;
        const uid = state.user ? state.user.id : null;
        return (state.history || []).filter(h => h.examId === examId && (!uid || !h.userId || h.userId === uid)).length;
      }

      function hashStr32(str) {
        let h = 2166136261 >>> 0;
        const s = String(str || '');
        for (let i = 0; i < s.length; i++) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return h >>> 0;
      }

      function mulberry32(seed) {
        let a = seed >>> 0;
        return function () {
          a |= 0;
          a = (a + 0x6D2B79F5) | 0;
          let t = Math.imul(a ^ (a >>> 15), 1 | a);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      }

      function shuffleWithRng(arr, rng) {
        const out = [...arr];
        for (let i = out.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          [out[i], out[j]] = [out[j], out[i]];
        }
        return out;
      }

      function prepareExamForCode(rawExam, codeStr) {
        const code = String(codeStr || '').trim().toUpperCase();
        if (!code || code === 'GOC' || code === 'ORIG') {
          return prepareExamForSession(rawExam, 'practice', false);
        }
        const rng = mulberry32(hashStr32(String(rawExam.id || 'dk') + '::' + code));
        const rawQs = Array.isArray(rawExam.questions) ? rawExam.questions : [];
        const defaultOrder = ['mcq', 'multi', 'tf', 'match', 'short', 'essay'];
        const seenTypes = [];
        rawQs.forEach(q => {
          const t = q.type || 'mcq';
          if (!seenTypes.includes(t)) seenTypes.push(t);
        });
        const partOrder = seenTypes.length ? seenTypes : defaultOrder;
        const grouped = [];
        partOrder.forEach(t => {
          const bucket = rawQs.filter(q => (q.type || 'mcq') === t);
          let orderedBucket;
          if (t === 'tf' && hasTinElectiveTracks(rawExam)) {
            const bChung = bucket.filter(q => getTfTrack(q) !== 'cs' && getTfTrack(q) !== 'ict');
            const bCs = bucket.filter(q => getTfTrack(q) === 'cs');
            const bIct = bucket.filter(q => getTfTrack(q) === 'ict');
            orderedBucket = [
              ...shuffleWithRng(bChung, rng),
              ...shuffleWithRng(bCs, rng),
              ...shuffleWithRng(bIct, rng)
            ];
          } else {
            orderedBucket = shuffleWithRng(bucket, rng);
          }
          const mapped = orderedBucket.map(q => {
            const copy = JSON.parse(JSON.stringify(q));
            if (copy.type === 'mcq' && Array.isArray(copy.options) && copy.options.length > 1) {
              const idxs = copy.options.map((_, i) => i);
              const mixed = shuffleWithRng(idxs, rng);
              copy.options = mixed.map(i => q.options[i]);
              copy.answer = mixed.indexOf(q.answer);
            } else if (copy.type === 'multi' && Array.isArray(copy.options) && copy.options.length > 1) {
              const idxs = copy.options.map((_, i) => i);
              const mixed = shuffleWithRng(idxs, rng);
              copy.options = mixed.map(i => q.options[i]);
              if (Array.isArray(q.answers)) copy.answers = q.answers.map(a => mixed.indexOf(a)).sort((x, y) => x - y);
            }
            return copy;
          });
          grouped.push(...mapped);
        });
        return { ...rawExam, code, _codePrepared: true, questions: grouped };
      }

      function prepareExamForSession(rawExam, mode, forceShuffle) {
        const doShuffle = typeof forceShuffle === 'boolean' ? forceShuffle : (mode === 'exam');
        const rawQs = Array.isArray(rawExam.questions) ? rawExam.questions : [];
        // Preserve exact section order of the exam (e.g., Phần I: Trắc nghiệm -> Phần II: Đúng/Sai -> Phần III: Trả lời ngắn -> Phần IV: Tự luận)
        const defaultOrder = ['mcq', 'multi', 'tf', 'match', 'short', 'essay'];
        const seenTypes = [];
        rawQs.forEach(q => {
          const t = q.type || 'mcq';
          if (!seenTypes.includes(t)) seenTypes.push(t);
        });
        const partOrder = seenTypes.length ? seenTypes : defaultOrder;
        const grouped = [];
        partOrder.forEach(t => {
          const bucket = rawQs.filter(q => (q.type || 'mcq') === t);
          // Shuffle strictly WITHIN each part (and for Tin học THPT TF, strictly within Chung / CS / ICT)
          let orderedBucket;
          if (t === 'tf' && hasTinElectiveTracks(rawExam)) {
            const bChung = bucket.filter(q => getTfTrack(q) !== 'cs' && getTfTrack(q) !== 'ict');
            const bCs = bucket.filter(q => getTfTrack(q) === 'cs');
            const bIct = bucket.filter(q => getTfTrack(q) === 'ict');
            orderedBucket = doShuffle
              ? [...shuffleArray(bChung), ...shuffleArray(bCs), ...shuffleArray(bIct)]
              : [...bChung, ...bCs, ...bIct];
          } else {
            orderedBucket = doShuffle ? shuffleArray(bucket) : bucket;
          }
          const mapped = orderedBucket.map(q => {
            if (doShuffle && q.type === 'mcq' && Array.isArray(q.options) && q.options.length === 4) {
              const indexed = q.options.map((txt, idx) => ({ txt, isAns: idx === Number(q.answer) }));
              const mixed = shuffleArray(indexed);
              return {
                ...q,
                options: mixed.map(m => m.txt),
                answer: mixed.findIndex(m => m.isAns)
              };
            }
            if (doShuffle && q.type === 'multi' && Array.isArray(q.options) && q.options.length > 1) {
              const ansSet = new Set((q.answers || []).map(Number));
              const indexed = q.options.map((txt, idx) => ({ txt, isAns: ansSet.has(idx) }));
              const mixed = shuffleArray(indexed);
              return {
                ...q,
                options: mixed.map(m => m.txt),
                answers: mixed.map((m, i) => (m.isAns ? i : -1)).filter(i => i >= 0)
              };
            }
            return { ...q };
          });
          grouped.push(...mapped);
        });
        return { ...rawExam, questions: grouped };
      }

      async function resumeAutosavedExam() {
        const saved = getValidExamAutosave();
        if (!saved) { showToast('Không tìm thấy bản lưu bài thi hợp lệ.', 'warn'); render(); return; }
        let examObj = saved.exam;
        if (!examObj && saved.examId) {
          const loaded = await ensureExamLoaded(saved.examId);
          if (!loaded || !loaded.questions || !loaded.questions.length) {
            showToast('Không thể tải lại đề thi đã lưu.', 'error');
            return;
          }
          examObj = (saved.examCode && saved.examCode !== 'GOC')
            ? prepareExamForCode(loaded, saved.examCode)
            : prepareExamForSession(loaded, saved.mode || 'exam', false);
        }
        clearInterval(timerInterval);
        state.examSession = {
          exam: examObj,
          mode: saved.mode,
          tinTrack: saved.tinTrack || (hasTinElectiveTracks(examObj) ? 'cs' : null),
          answers: saved.answers || {},
          flags: saved.flags || {},
          revealedHints: {},
          currentIndex: saved.currentIndex || 0,
          secondsLeft: Math.max(10, saved.secondsLeft || (examObj.duration || 45) * 60),
          startedAt: Date.now(),
          tabSwitches: saved.tabSwitches || 0,
          violationLogs: saved.violationLogs || [],
          lastViolationAt: 0,
          fullscreenEntered: false,
          allowExitFullscreen: false,
          submitting: false,
          isMistakeDrill: Boolean(saved.isMistakeDrill),
          viewMode: saved.viewMode || 'scroll'
        };
        if (saved.mode === 'exam') requestExamFullscreen();
        state.view = 'exam';
        updateHeaderUI();
        render();
        showToast('Đã khôi phục bài làm trước đó!', 'success');
        if (saved.mode === 'exam') startExamCountdownInterval();
      }

      function startExamCountdownInterval() {
        clearInterval(timerInterval);
        timerInterval = setInterval(() => {
          if (!state.examSession || state.view !== 'exam') {
            clearInterval(timerInterval);
            return;
          }
          state.examSession.secondsLeft--;
          if (state.examSession.secondsLeft % 5 === 0) saveExamAutosave();
          const timerEl = document.getElementById('examTimerDisplay');
          if (timerEl) {
            timerEl.textContent = formatTime(state.examSession.secondsLeft);
            if (state.examSession.secondsLeft <= 300) {
              timerEl.classList.add('bg-rose-600', 'text-white', 'border-rose-600', 'animate-pulse');
              timerEl.classList.remove('bg-sky-50', 'dark:bg-slate-800', 'border-sky-200/80', 'dark:border-slate-700', 'text-knavy', 'dark:text-ksky');
            }
          }
          if (state.examSession.secondsLeft <= 0) {
            clearInterval(timerInterval);
            showToast('Hết giờ làm bài! Hệ thống đang tự động nộp bài.', 'warn');
            submitExam();
          }
        }, 1000);
      }

      function getExamPartSummary(exam) {
        if (exam && exam._lazy && Array.isArray(exam._partSummary) && (!exam.questions || !exam.questions.length)) {
          return exam._partSummary;
        }
        const qs = Array.isArray(exam && exam.questions) ? exam.questions : [];
        const defs = [
          { type: 'mcq', label: 'PHẦN I - TRẮC NGHIỆM' },
          { type: 'multi', label: 'TRẮC NGHIỆM NHIỀU ĐÁP ÁN' },
          { type: 'tf', label: 'PHẦN II - ĐÚNG SAI' },
          { type: 'match', label: 'GHÉP HỢP (4 CẶP)' },
          { type: 'short', label: 'PHẦN III - TRẢ LỜI NGẮN' },
          { type: 'essay', label: 'PHẦN TỰ LUẬN' }
        ];
        const parts = [];
        defs.forEach(d => {
          const matched = qs.filter(q => q.type === d.type);
          if (matched.length) {
            const pts = matched.reduce((acc, q) => acc + (Number(q.points) || getQuestionDefaultPoints(exam.term, exam.subject, q.type)), 0);
            parts.push({ type: d.type, label: d.label, count: matched.length, points: Math.round(pts * 10) / 10 });
          }
        });
        return parts;
      }

      function loadExamViaScriptTag(examId) {
        return new Promise((resolve, reject) => {
          window.__DK_INLINE_EXAMS__ = window.__DK_INLINE_EXAMS__ || {};
          if (window.__DK_INLINE_EXAMS__[examId]) {
            resolve(window.__DK_INLINE_EXAMS__[examId]);
            return;
          }
          const script = document.createElement('script');
          script.src = `./exams/${encodeURIComponent(examId)}.js`;
          script.async = true;
          script.onload = () => {
            script.remove();
            const data = window.__DK_INLINE_EXAMS__ && window.__DK_INLINE_EXAMS__[examId];
            if (data) resolve(data);
            else reject(new Error('Exam script loaded without data'));
          };
          script.onerror = () => {
            script.remove();
            reject(new Error('Failed to load exam script'));
          };
          document.head.appendChild(script);
        });
      }

      async function ensureExamLoaded(examIdOrObj) {
        const exam = typeof examIdOrObj === 'string'
          ? getAllExams().find(e => e.id === examIdOrObj)
          : examIdOrObj;
        if (!exam) return null;
        if (typeof mysqlApi !== 'undefined' && mysqlApi.ready && state.user && !exam._serverGraded) {
          try {
            const sRes = await fetch(`/api/exams/${encodeURIComponent(exam.id)}/take`, { cache: 'no-store', credentials: 'same-origin' });
            if (sRes.ok) {
              const sData = await sRes.json();
              if (sData && sData.ok && sData.exam && Array.isArray(sData.exam.questions)) {
                exam.questions = sData.exam.questions;
                exam._lazy = false;
                exam._serverGraded = true;
                return exam;
              }
            }
          } catch {}
        }
        if (!exam._lazy && Array.isArray(exam.questions) && exam.questions.length) return exam;
        if (exam._loadingPromise) return exam._loadingPromise;
        exam._loadingPromise = (async () => {
          try {
            let data = (window.__DK_INLINE_EXAMS__ && window.__DK_INLINE_EXAMS__[exam.id]) || null;
            if (!data) {
              if (location.protocol === 'file:') {
                data = await loadExamViaScriptTag(exam.id);
              } else {
                try {
                  const res = await fetch(`./exams/${encodeURIComponent(exam.id)}.json`, { cache: 'no-cache' });
                  if (!res.ok) throw new Error('HTTP ' + res.status);
                  data = await res.json();
                } catch (fetchErr) {
                  data = await loadExamViaScriptTag(exam.id);
                }
              }
            }
            const qs = Array.isArray(data && data.questions) ? data.questions : [];
            if (data && data._vault) {
              const bin = atob(data._vault);
              const mk = 'DKSCHOOL_VAULT_2026_V4_KEY';
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) ^ mk.charCodeAt(i % mk.length);
              const kv = JSON.parse(new TextDecoder().decode(bytes));
              qs.forEach(q => {
                const v = kv[q.id];
                if (!v) return;
                if (q.type === 'mcq') q.answer = v.a;
                else if (q.type === 'tf' && Array.isArray(q.statements) && Array.isArray(v.a)) {
                  q.statements.forEach((st, idx) => { st.answer = Boolean(v.a[idx]); });
                } else if (q.type === 'short') q.answer = v.a;
                else if (q.type === 'multi') q.answers = v.a;
                if (v.e !== undefined) q.explanation = v.e;
              });
            }
            exam.questions = qs;
            exam._lazy = false;
            return exam;
          } catch (err) {
            showToast('Không thể tải dữ liệu đề thi. Hãy chắc chắn thư mục exams/ nằm cùng cấp với index.html.', 'error');
            return exam;
          } finally {
            delete exam._loadingPromise;
          }
        })();
        return exam._loadingPromise;
      }

      async function startExam(examIdOrObj, mode = 'exam', skipRules = false) {
        const exam = await ensureExamLoaded(examIdOrObj);
        if (!exam || !exam.questions || !exam.questions.length) {
          showToast('Không tìm thấy đề thi.', 'error');
          return;
        }
        // Cho phép làm đề trực tiếp cả khi chưa đăng nhập (lưu kết quả cục bộ)

        if (!skipRules) {
          pendingExamLaunch = { exam, mode };
          const attemptCount = getExamAttemptCount(exam.id);
          const codeSel = document.getElementById('examRulesCodeSelect');
          if (codeSel) {
            codeSel.value = attemptCount >= 1 ? 'RAND' : 'GOC';
          }
          const titleEl = document.getElementById('examRulesTitle');
          if (titleEl) titleEl.textContent = exam.title;
          const metaEl = document.getElementById('examRulesMeta');
          const roomName = (exam.grade === 'rieng' || ['vsat', 'hsca', 'vact', 'spt'].includes(exam.term))
            ? `Phòng thi riêng ${termLabel(exam.term)}`
            : `Phòng luyện đề ${termLabel(exam.term)}`;
          const modeLabel = mode === 'exam' ? 'Thi thật · Luyện đủ đề' : 'Tự luyện · Có gợi ý & lời giải';
          if (metaEl) metaEl.textContent = `Phòng: ${roomName} · ${subjectName(exam.subject)} · ${modeLabel}`;

          const bpRule = getExamBlueprint(exam.term, exam.subject);
          const scoreRuleEl = document.getElementById('examRulesScoringText');
          if (scoreRuleEl && bpRule) scoreRuleEl.textContent = bpRule.ruleText;

          const parts = getExamPartSummary(exam);
          const totalPtsAll = parts.reduce((acc, p) => acc + (p.points || 0), 0);
          let assignedMin = 0;
          const partDurations = parts.map((p, idx) => {
            if (idx === parts.length - 1) return Math.max(1, (exam.duration || 15) - assignedMin);
            const share = totalPtsAll > 0 ? (p.points / totalPtsAll) : (p.count / Math.max(1, exam.questions.length));
            const m = Math.max(1, Math.round((exam.duration || 15) * share));
            assignedMin += m;
            return m;
          });
          const tbody = document.getElementById('examRulesPartTable');
          if (tbody) {
            tbody.innerHTML = parts.map((p, idx) => `
              <tr>
                <td class="py-3 pr-2 font-extrabold text-slate-800 dark:text-slate-100">${esc(p.label)}</td>
                <td class="py-3 px-2 text-right font-mono font-semibold text-slate-700 dark:text-slate-300">${p.count}</td>
                <td class="py-3 pl-2 text-right font-mono text-slate-600 dark:text-slate-300">${mode === 'exam' ? partDurations[idx] + ' phút' : 'Tự do'}</td>
              </tr>
            `).join('');
          }
          const totQEl = document.getElementById('examRulesTotalQs');
          const totDEl = document.getElementById('examRulesTotalDur');
          if (totQEl) totQEl.textContent = `${exam.questions.length} câu`;
          if (totDEl) totDEl.textContent = mode === 'exam' ? `${exam.duration} phút` : 'Tự do';

          const pillEl = document.getElementById('examRulesModePill');
          if (pillEl) {
            pillEl.textContent = attemptCount >= 1
              ? `Lần ${attemptCount + 1} · Đảo câu hỏi & đáp án`
              : 'Lần 1 · Giữ cấu trúc gốc';
          }

          const mExamBtn = document.getElementById('rulesModeExamBtn');
          const mPracBtn = document.getElementById('rulesModePracticeBtn');
          const activeM = 'px-2.5 py-1 rounded-full bg-sky-600 text-white transition-all';
          const idleM = 'px-2.5 py-1 rounded-full text-slate-600 dark:text-slate-300 transition-all';
          if (mExamBtn) mExamBtn.className = mode === 'exam' ? activeM : idleM;
          if (mPracBtn) mPracBtn.className = mode === 'practice' ? activeM : idleM;

          const timeBullet = document.getElementById('examRulesTimeBullet');
          if (timeBullet) {
            timeBullet.innerHTML = mode === 'exam'
              ? `Bạn có <strong>${exam.duration} phút</strong>, tính từ khi bấm “Bắt đầu làm bài”. Hết giờ, bài được nộp tự động.`
              : 'Chế độ <strong>Tự luyện</strong> không giới hạn thời gian — bạn có thể xem gợi ý và lời giải chi tiết ngay trong lúc làm.';
          }
          document.getElementById('examRulesModal').classList.remove('hidden');
          return;
        }
        clearInterval(timerInterval);
        const sessionExam = (exam && exam._codePrepared) ? prepareExamForSession(exam, mode, false) : prepareExamForSession(exam, mode, getExamAttemptCount(exam.id) >= 1);
        state.examScratchpad = '';
        state.examSession = {
          exam: sessionExam,
          mode,
          tinTrack: hasTinElectiveTracks(sessionExam) ? 'cs' : null,
          answers: {},
          flags: {},
          revealedHints: {},
          currentIndex: 0,
          secondsLeft: sessionExam.duration * 60,
          startedAt: Date.now(),
          tabSwitches: 0,
          violationLogs: [],
          lastViolationAt: 0,
          fullscreenEntered: false,
          allowExitFullscreen: false,
          submitting: false,
          isMistakeDrill: Boolean(sessionExam.isMistakeDrill),
          viewMode: 'scroll'
        };
        saveExamAutosave();
        if (mode === 'exam') {
          requestExamFullscreen();
        }
        state.view = 'exam';
        updateHeaderUI();
        render();
        window.scrollTo({ top: 0, behavior: 'instant' });

        if (mode === 'exam') {
          showToast('Đã bật toàn màn hình, chống chụp màn hình, đảo đề & tự động lưu bài.', 'info');
          startExamCountdownInterval();
        }
      }

      document.addEventListener('keydown', (e) => {
        if (state.view !== 'exam' || !state.examSession) return;
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        const s = state.examSession;
        if ((s.viewMode || 'scroll') !== 'single') return;
        const q = s.exam.questions[s.currentIndex];
        if (e.key === 'ArrowRight' && s.currentIndex < s.exam.questions.length - 1) {
          s.currentIndex++;
          renderExamRoom(document.getElementById('appMain'));
        } else if (e.key === 'ArrowLeft' && s.currentIndex > 0) {
          s.currentIndex--;
          renderExamRoom(document.getElementById('appMain'));
        } else if (q && q.type === 'mcq' && ['1', '2', '3', '4'].includes(e.key)) {
          s.answers[q.id] = Number(e.key) - 1;
          saveExamAutosave();
          renderExamRoom(document.getElementById('appMain'));
        }
      });

      document.addEventListener('visibilitychange', () => {
        if (document.hidden && state.view === 'exam' && state.examSession && state.examSession.mode === 'exam') {
          recordExamViolation('Chuyển sang tab trình duyệt hoặc ứng dụng khác trong lúc đang làm bài.');
        }
      });

      const handleFullscreenChange = () => {
        const s = state.examSession;
        if (!s || state.view !== 'exam' || s.mode !== 'exam') return;
        if (isDocFullscreen()) {
          s.fullscreenEntered = true;
        } else if (s.fullscreenEntered && !s.allowExitFullscreen && !s.submitting && (Date.now() - (s.startedAt || 0) >= 3000)) {
          recordExamViolation('Thoát khỏi chế độ toàn màn hình khi chưa nộp bài.');
        }
      };
      document.addEventListener('fullscreenchange', handleFullscreenChange);
      document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

      const blockExamCopy = (e) => {
        if (state.view === 'exam' && state.examSession && state.examSession.mode === 'exam') {
          const tag = (e.target && e.target.tagName) || '';
          if (tag === 'INPUT' || tag === 'TEXTAREA') return;
          e.preventDefault();
          showToast('Chế độ Thi thật không cho phép sao chép nội dung đề.', 'warn');
        }
      };
      document.addEventListener('copy', blockExamCopy);
      document.addEventListener('cut', blockExamCopy);
      document.addEventListener('contextmenu', blockExamCopy);

      // =========================================================
      // 6B. ANTI-SCREENSHOT & PRIVACY SHIELD (STRICT EXAM MODE)
      // =========================================================
      let examWatermarkInterval = null;
      let examBlurViolationTimer = null;
      let examCurtainAutoHideTimer = null;

      function isStrictExamActive() {
        return Boolean(
          state.view === 'exam' &&
          state.examSession &&
          state.examSession.mode === 'exam' &&
          !state.examSession.allowExitFullscreen &&
          !state.examSession.submitting
        );
      }

      function getExamForensicText() {
        const u = state.user;
        const name = (u && u.name ? u.name : 'Thí sinh DKSCHOOL').replace(/[<>&"']/g, '');
        const sbd = (u && u.sbd ? u.sbd : 'DKS').replace(/[<>&"']/g, '');
        const email = (u && u.email ? u.email : '').replace(/[<>&"']/g, '');
        const now = new Date();
        const timeStr = now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const dateStr = now.toLocaleDateString('vi-VN');
        return { name, sbd, email, timeStr, dateStr };
      }

      function updateExamWatermark() {
        const el = document.getElementById('examWatermarkOverlay');
        const info = getExamForensicText();
        const stampEl = document.getElementById('examQuestionSecurityStamp');
        if (stampEl) {
          stampEl.textContent = `Bảo mật đề thi · ${info.sbd} · ${info.name}${info.email ? ' · ' + info.email : ''} · ${info.timeStr} ${info.dateStr}`;
        }
        if (!el) return;
        const line1 = `DKSCHOOL • ${info.sbd}`;
        const line2 = `${info.name} • ${info.timeStr}`;
        const line3 = info.email || info.dateStr;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="250" height="145">` +
          `<g transform="rotate(-24 125 72)" fill="#0369A1" font-family="sans-serif" font-weight="700">` +
          `<line x1="-20" y1="22" x2="270" y2="22" stroke="#0369A1" stroke-width="0.6" stroke-dasharray="4 6" opacity="0.35"/>` +
          `<text x="12" y="64" font-size="13" letter-spacing="0.8">${line1}</text>` +
          `<text x="12" y="83" font-size="11.5" opacity="0.92">${line2}</text>` +
          `<text x="12" y="100" font-size="10" opacity="0.78">${line3}</text>` +
          `</g></svg>`;
        el.style.backgroundImage = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
      }

      function activateExamPrivacyCurtain(reasonMsg, autoHideMs = 0) {
        if (!isStrictExamActive()) return;
        clearTimeout(examCurtainAutoHideTimer);
        document.body.classList.add('exam-privacy-blur');
        const curtain = document.getElementById('examPrivacyCurtain');
        const msgEl = document.getElementById('examCurtainMsg');
        if (msgEl && reasonMsg) msgEl.textContent = reasonMsg;
        if (curtain) curtain.classList.remove('hidden');
        if (autoHideMs > 0) {
          examCurtainAutoHideTimer = setTimeout(() => {
            if (document.hasFocus() && document.getElementById('violationModal')?.classList.contains('hidden')) {
              deactivateExamPrivacyCurtain();
            }
          }, autoHideMs);
        }
      }

      function deactivateExamPrivacyCurtain() {
        clearTimeout(examCurtainAutoHideTimer);
        document.body.classList.remove('exam-privacy-blur');
        const curtain = document.getElementById('examPrivacyCurtain');
        if (curtain) curtain.classList.add('hidden');
      }

      function syncExamAntiCapture() {
        const active = isStrictExamActive();
        document.body.classList.toggle('exam-anti-capture', active);
        const wm = document.getElementById('examWatermarkOverlay');
        if (active) {
          if (wm) {
            updateExamWatermark();
            wm.classList.remove('hidden');
          }
          if (!examWatermarkInterval) {
            examWatermarkInterval = setInterval(() => {
              if (isStrictExamActive()) updateExamWatermark();
            }, 15000);
          }
        } else {
          if (wm) wm.classList.add('hidden');
          deactivateExamPrivacyCurtain();
          if (examWatermarkInterval) {
            clearInterval(examWatermarkInterval);
            examWatermarkInterval = null;
          }
          clearTimeout(examBlurViolationTimer);
        }
      }

      function handleAntiScreenshotKey(e) {
        if (!isStrictExamActive()) return;
        const k = (e.key || '').toLowerCase();
        const isPrintScreen = e.key === 'PrintScreen' || e.code === 'PrintScreen' || e.keyCode === 44;
        const isOsScreenshot = (e.metaKey || e.ctrlKey) && e.shiftKey && ['s', '3', '4', '5'].includes(k);
        const isPrintShortcut = (e.metaKey || e.ctrlKey) && k === 'p';
        const isDevTools = e.key === 'F12' || ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(k)) || ((e.ctrlKey || e.metaKey) && k === 'u');

        if (!isPrintScreen && !isOsScreenshot && !isPrintShortcut && !isDevTools) return;

        e.preventDefault();
        e.stopPropagation();

        if (isPrintScreen || isOsScreenshot) {
          activateExamPrivacyCurtain('Phát hiện thao tác chụp màn hình trong phòng thi. Nội dung đề đã được ẩn tức thì để bảo mật.', 3500);
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText('DKSCHOOL — Cấm chụp màn hình trong phòng thi.').catch(() => {});
          }
          recordExamViolation('Phát hiện thao tác chụp màn hình trong lúc đang làm bài.');
        } else if (isPrintShortcut) {
          activateExamPrivacyCurtain('Hệ thống cấm in hoặc lưu PDF đề thi trong thời gian làm bài.', 3000);
          recordExamViolation('Cố gắng in hoặc xuất PDF đề thi trong lúc đang làm bài.');
        } else if (isDevTools) {
          activateExamPrivacyCurtain('Hệ thống cấm mở công cụ kiểm tra trình duyệt (DevTools) trong lúc thi.', 3000);
          recordExamViolation('Cố gắng mở công cụ kiểm tra mã nguồn (DevTools) trong phòng thi.');
        }
      }
      document.addEventListener('keydown', handleAntiScreenshotKey, true);
      document.addEventListener('keyup', (e) => {
        if (!isStrictExamActive()) return;
        if (e.key === 'PrintScreen' || e.code === 'PrintScreen' || e.keyCode === 44) {
          handleAntiScreenshotKey(e);
        }
      }, true);

      window.addEventListener('blur', () => {
        if (!isStrictExamActive()) return;
        if (state.examSession && (Date.now() - (state.examSession.startedAt || 0) < 3000)) return;
        activateExamPrivacyCurtain('Cửa sổ phòng thi vừa mất tiêu điểm (chuyển ứng dụng hoặc mở công cụ chụp màn hình).');
        clearTimeout(examBlurViolationTimer);
        examBlurViolationTimer = setTimeout(() => {
          if (isStrictExamActive() && !document.hasFocus() && !document.hidden) {
            recordExamViolation('Rời khỏi cửa sổ phòng thi hoặc mở công cụ chụp màn hình ngoài trình duyệt.');
          }
        }, 900);
      });

      window.addEventListener('focus', () => {
        clearTimeout(examBlurViolationTimer);
        if (isStrictExamActive()) {
          const vModal = document.getElementById('violationModal');
          if (!vModal || vModal.classList.contains('hidden')) {
            deactivateExamPrivacyCurtain();
          }
        }
      });

      window.addEventListener('beforeprint', () => {
        if (!isStrictExamActive()) return;
        activateExamPrivacyCurtain('Hệ thống cấm in hoặc lưu PDF đề thi trong lúc làm bài.');
        recordExamViolation('Cố gắng in hoặc lưu PDF đề thi trong lúc đang làm bài.');
      });

      document.addEventListener('dragstart', (e) => {
        if (isStrictExamActive()) e.preventDefault();
      });

      function isQuestionAnswered(q, ans) {
        if (ans === undefined || ans === null) return false;
        if (q.type === 'mcq') return true;
        if (q.type === 'multi') return Array.isArray(ans) && ans.length > 0;
        if (q.type === 'tf') return Object.keys(ans).length === (q.statements || []).length;
        if (q.type === 'match') return Object.keys(ans).length === (q.pairs || []).length;
        if (q.type === 'short' || q.type === 'essay') return String(ans).trim().length > 0;
        return false;
      }

      function renderPracticePanelHtml(q, s, qIdx) {
        if (s.mode !== 'practice') return '';
        const rev = s.revealedHints[q.id] || 0;
        return `
          <div id="q-practice-${qIdx}" data-q-idx="${qIdx}" class="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div class="flex flex-wrap gap-2">
              <button type="button" data-q-idx="${qIdx}" class="toggle-hint-btn px-3.5 py-2 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 border border-sky-200 dark:border-sky-800 text-xs font-bold hover:bg-sky-100 transition-colors">
                ${rev >= 1 ? 'Ẩn gợi ý' : 'Xem gợi ý làm bài'}
              </button>
              ${rev >= 1 ? `
                <button type="button" data-q-idx="${qIdx}" class="toggle-sol-btn px-3.5 py-2 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-kmint border border-teal-200 dark:border-teal-800 text-xs font-bold hover:bg-teal-100 transition-colors">
                  ${rev >= 2 ? 'Đã mở lời giải' : 'Mở lời giải chi tiết'}
                </button>
              ` : ''}
            </div>
            ${rev >= 1 ? `
              <div class="p-4 rounded-2xl bg-sky-50/80 dark:bg-slate-800/80 border border-sky-200 dark:border-slate-700 text-sm">
                <div class="font-bold text-kskyDark dark:text-ksky text-xs mb-1">Gợi ý tư duy:</div>
                <p>${esc(q.hint || 'Đọc kỹ dữ kiện đề bài trước khi tính toán.')}</p>
              </div>
            ` : ''}
            ${rev >= 2 ? `
              <div class="p-4 rounded-2xl bg-teal-50/80 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-sm space-y-2.5">
                <div class="font-bold text-teal-800 dark:text-kmint text-xs">Lời giải chi tiết:</div>
                <div class="dk-solution-body">${renderFormattedExplanation(q.explanation || ((q.explanationImage || q.explanationFile) ? 'Xem tệp/ảnh lời giải đính kèm bên dưới.' : 'Chưa có lời giải chi tiết.'), q)}</div>
                ${q.explanationImage ? `
                  <div class="flex justify-center pt-1">
                    <button type="button" data-zoom-img="${q.explanationImage}" class="zoom-img-btn rounded-xl border border-teal-200 dark:border-teal-800 bg-white p-2 hover:border-teal-400 transition-colors shadow-sm">
                      <img src="${q.explanationImage}" alt="Ảnh lời giải chi tiết" class="mx-auto block max-h-64 max-w-full h-auto object-contain rounded-lg" />
                      <span class="block text-center text-[11px] font-semibold text-teal-700 mt-1.5">Chạm vào ảnh để phóng to</span>
                    </button>
                  </div>
                ` : ''}
                ${renderExplainFileCard(q.explanationFile)}
              </div>
            ` : ''}
          </div>
        `;
      }

      function bindPracticePanelEvents(panelEl, q, s, qIdx) {
        if (!panelEl) return;
        const hintBtn = panelEl.querySelector('.toggle-hint-btn');
        if (hintBtn) {
          hintBtn.addEventListener('click', () => {
            s.revealedHints[q.id] = (s.revealedHints[q.id] || 0) >= 1 ? 0 : 1;
            panelEl.outerHTML = renderPracticePanelHtml(q, s, qIdx);
            const nextPanel = document.getElementById(`q-practice-${qIdx}`);
            bindPracticePanelEvents(nextPanel, q, s, qIdx);
            if (nextPanel) {
              nextPanel.querySelectorAll('.zoom-img-btn').forEach(btn => btn.addEventListener('click', () => openImageLightbox(btn.dataset.zoomImg)));
              renderMathInContainer(nextPanel);
            }
          });
        }
        const solBtn = panelEl.querySelector('.toggle-sol-btn');
        if (solBtn) {
          solBtn.addEventListener('click', () => {
            s.revealedHints[q.id] = 2;
            panelEl.outerHTML = renderPracticePanelHtml(q, s, qIdx);
            const nextPanel = document.getElementById(`q-practice-${qIdx}`);
            bindPracticePanelEvents(nextPanel, q, s, qIdx);
            if (nextPanel) {
              nextPanel.querySelectorAll('.zoom-img-btn').forEach(btn => btn.addEventListener('click', () => openImageLightbox(btn.dataset.zoomImg)));
              renderMathInContainer(nextPanel);
            }
          });
        }
      }

      function renderExamRoom(root) {
        const s = state.examSession;
        if (!s || !s.exam || !Array.isArray(s.exam.questions) || !s.exam.questions.length) { navigate('dashboard'); return; }
        if (!s.viewMode) s.viewMode = 'scroll';
        const isScroll = s.viewMode === 'scroll';
        const totalQ = s.exam.questions.length;
        s.currentIndex = Math.max(0, Math.min(s.currentIndex || 0, totalQ - 1));
        const q = s.exam.questions[s.currentIndex];
        if (!q) { navigate('dashboard'); return; }
        const hasElective = hasTinElectiveTracks(s.exam);
        if (hasElective && !s.tinTrack) s.tinTrack = 'cs';
        const activeQs = hasElective ? s.exam.questions.filter(item => !isSkippedTrackQuestion(item, s.tinTrack)) : s.exam.questions;
        const activeTotalQ = activeQs.length;
        const answeredCount = activeQs.filter(item => isQuestionAnswered(item, s.answers[item.id])).length;

        const getQTypeTag = (item) => ({
          mcq: 'Trắc nghiệm 4 lựa chọn',
          multi: 'Trắc nghiệm nhiều đáp án (H-SCA)',
          tf: s.exam.term === 'vsat' ? 'Đúng / Sai 4 tiểu mục (V-SAT)' : 'Trắc nghiệm Đúng / Sai (4 ý)',
          match: 'Ghép hợp 4 cặp (V-SAT)',
          short: 'Trả lời ngắn',
          essay: s.exam.term === 'vsat' ? 'Viết luận Ngữ văn (V-SAT)' : 'Phần Tự luận'
        }[item.type] || 'Câu hỏi');

        const roman = ['I', 'II', 'III', 'IV', 'V', 'VI'];
        const typeLabels = {
          mcq: 'Trắc nghiệm',
          multi: 'Nhiều đáp án',
          tf: 'Đúng / Sai',
          match: 'Ghép hợp',
          short: 'Trả lời ngắn',
          essay: 'Tự luận'
        };
        const groups = [];
        s.exam.questions.forEach((item, idx) => {
          const t = item.type || 'mcq';
          let g = groups.find(x => x.type === t);
          if (!g) {
            g = { type: t, label: typeLabels[t] || 'Câu hỏi', items: [] };
            groups.push(g);
          }
          g.items.push({ item, idx });
        });

        const renderQuestionCardHtml = (item, idx, showSecurityInside = false) => {
          const isSkipped = hasElective && isSkippedTrackQuestion(item, s.tinTrack);
          const flagged = Boolean(s.flags[item.id]);
          return `
            <article id="exam-q-card-${idx}" data-q-card="${idx}" class="glass-panel rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-sky-100 dark:border-slate-800 shadow-sm space-y-4 scroll-mt-24 ${isSkipped ? 'opacity-75' : ''}">
              <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="px-3 py-1 rounded-xl bg-knavy text-white font-mono text-xs font-extrabold">Câu ${idx + 1}${isScroll ? '' : ' / ' + totalQ}</span>
                  <span class="text-xs font-bold text-sky-700 dark:text-sky-300">${getQTypeTag(item)}</span>
                </div>
                <div class="flex items-center gap-2">
                  <span class="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">${esc(item.level || 'Chuẩn')}</span>
                  <button type="button" data-flag-q="${idx}" class="flag-question-btn px-3 py-1 rounded-lg text-xs font-bold border transition-colors ${
                    flagged
                      ? 'bg-amber-400 text-knavy border-amber-500 shadow-sm'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-amber-50 dark:hover:bg-slate-800'
                  }">${flagged ? '★ Đã gắn cờ' : '☆ Gắn cờ'}</button>
                </div>
              </div>

              ${showSecurityInside && s.mode === 'exam' ? `
                <div class="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-sky-50/85 dark:bg-sky-950/40 border border-sky-200/80 dark:border-sky-800/70 text-[11px] font-semibold text-sky-900 dark:text-sky-200 select-none">
                  <svg class="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg>
                  <span class="truncate font-mono">Bảo mật đề thi · ${esc(state.user ? state.user.sbd : 'DKS')} · ${esc(state.user ? state.user.name : 'Thí sinh')}${state.user && state.user.email ? ' · ' + esc(state.user.email) : ''} · ${new Date().toLocaleTimeString('vi-VN')} ${new Date().toLocaleDateString('vi-VN')}</span>
                </div>
              ` : ''}

              ${isSkipped ? `
                <div class="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div class="text-amber-900 dark:text-amber-200 font-semibold">
                    Câu này thuộc <strong>${esc(tinTrackLabel(getTfTrack(item)))}</strong> — định hướng bạn đang <strong>bỏ trống</strong> (đang chọn ${esc(tinTrackLabel(s.tinTrack))}).
                  </div>
                  <button type="button" data-switch-track="${getTfTrack(item)}" class="switch-tin-track-btn px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-extrabold text-[11px] shrink-0">Chuyển sang định hướng này</button>
                </div>
              ` : ''}

              <div style="font-size: ${state.examFontSize}px" class="exam-question-text ${s.mode === 'exam' ? 'select-none ' : ''}font-medium text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-line">
                ${renderRichMathHtml(item.text)}
              </div>

              ${renderCodeTableHtml(item)}

              ${item.image ? `
                <div class="flex justify-center">
                  <button type="button" data-zoom-img="${item.image}" class="zoom-img-btn mx-auto block max-w-full rounded-2xl overflow-hidden border border-sky-100 dark:border-slate-700 bg-white p-3 hover:border-sky-400 transition-colors text-center shadow-sm">
                    <img src="${item.image}" alt="Hình minh họa câu ${idx + 1}" class="max-h-72 max-w-full h-auto mx-auto object-contain rounded-lg" />
                    <span class="block text-center text-[11px] font-semibold text-sky-700 mt-2">Chạm vào hình để phóng to</span>
                  </button>
                </div>
              ` : ''}

              <div id="questionAnswerArea-${idx}" class="question-answer-area" data-q-idx="${idx}">
                ${renderQuestionInput(item, s.answers[item.id], s.exam.term, idx)}
              </div>

              ${renderPracticePanelHtml(item, s, idx)}

              ${!isScroll ? `
                <!-- Single-Question Bottom Navigation Bar -->
                <div class="flex items-center justify-between gap-3 pt-5 border-t border-slate-100 dark:border-slate-800">
                  <button type="button" id="prevQBtn" ${s.currentIndex === 0 ? 'disabled' : ''} class="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-bold disabled:opacity-35 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">
                    ← Câu trước
                  </button>
                  <span class="hidden sm:inline font-mono text-xs font-bold text-slate-500 dark:text-slate-400">
                    Câu ${s.currentIndex + 1} / ${totalQ}
                  </span>
                  <button type="button" id="nextQBtn" class="px-5 py-2.5 rounded-xl bg-knavy hover:bg-slate-800 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors">
                    ${s.currentIndex === totalQ - 1 ? 'Hoàn tất & Nộp bài →' : 'Câu tiếp theo →'}
                  </button>
                </div>
              ` : ''}
            </article>
          `;
        };

        root.innerHTML = `
          <div class="max-w-6xl mx-auto space-y-3.5 sm:space-y-4">
            <!-- Clean Pro Exam Top Bar -->
            <header class="glass-panel rounded-2xl px-3.5 sm:px-5 py-3 sm:py-3.5 border border-sky-100 dark:border-slate-800 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3">
              <div class="w-full lg:w-auto lg:min-w-0 lg:flex-1 space-y-1.5">
                <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                  <span class="px-2 py-0.5 rounded-md bg-knavy text-white font-bold whitespace-nowrap">${esc(subjectName(s.exam.subject))}</span>
                  <span class="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-slate-800 text-sky-800 dark:text-sky-300 font-bold whitespace-nowrap">
                    ${s.mode === 'exam' ? 'Thi thật' : 'Tự luyện'}
                  </span>
                  ${s.mode === 'exam' ? `
                    <span class="text-slate-500 dark:text-slate-400 whitespace-nowrap">Vi phạm: <strong id="tabSwitchCount" class="font-mono text-rose-600 dark:text-kcoral">${s.tabSwitches}/3</strong></span>
                    <span id="violationStatusPill" class="whitespace-nowrap ${s.tabSwitches === 0 ? 'px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold' : (s.tabSwitches === 1 ? 'px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 font-bold' : 'px-2 py-0.5 rounded-md bg-rose-600 text-white font-bold')}">
                      ${s.tabSwitches === 0 ? 'Đang giám sát' : (s.tabSwitches === 1 ? 'Cảnh cáo (1/3)' : 'Trừ 50% điểm (2/3)')}
                    </span>
                  ` : ''}
                </div>
                <h1 class="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white leading-snug lg:truncate">${esc(s.exam.title)}</h1>
              </div>

              <div class="w-full lg:w-auto pt-2.5 border-t border-slate-100 dark:border-slate-800 lg:pt-0 lg:border-t-0 flex flex-wrap items-center justify-between lg:justify-end gap-2 shrink-0">
                <div class="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-[11px] font-bold">
                  <button type="button" data-exam-view="scroll" class="exam-view-mode-btn px-2.5 py-1.5 rounded-lg transition-all whitespace-nowrap ${isScroll ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'}">Cuộn liên tục</button>
                  <button type="button" data-exam-view="single" class="exam-view-mode-btn px-2.5 py-1.5 rounded-lg transition-all whitespace-nowrap ${!isScroll ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'}">Từng câu</button>
                </div>

                <div id="examTimerDisplay" class="inline-flex items-center gap-1.5 font-mono font-extrabold text-sm sm:text-base px-3 py-1.5 rounded-xl border ${s.mode === 'exam' && s.secondsLeft <= 300 ? 'bg-rose-600 text-white border-rose-600 animate-pulse' : 'bg-sky-50 dark:bg-slate-800 border-sky-200/80 dark:border-slate-700 text-knavy dark:text-ksky'}">
                  ${s.mode === 'exam' ? formatTime(s.secondsLeft) : 'Không giới hạn'}
                </div>

                <div class="flex items-center gap-1.5">
                  <div class="hidden sm:flex items-center border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden text-xs font-bold bg-white dark:bg-slate-900">
                    <button type="button" id="fontDecBtn" title="Thu nhỏ chữ" class="px-2.5 py-2 text-slate-700 dark:text-slate-200 hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors">A-</button>
                    <button type="button" id="fontIncBtn" title="Phóng to chữ" class="px-2.5 py-2 border-l border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors">A+</button>
                  </div>
                  <button type="button" id="fullscreenExamBtn" title="Toàn màn hình" class="hidden sm:inline-flex items-center justify-center w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-sm hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors">⛶</button>
                  <button type="button" id="exitExamBtn" class="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">Thoát</button>
                  <button type="button" id="submitExamBtn" class="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors">Nộp bài</button>
                </div>
              </div>
            </header>

            <!-- Balanced 2-Column Exam Workspace -->
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
              <!-- Main Question Stage (Continuous Scroll OR Single Question) -->
              <div class="lg:col-span-8 space-y-4">
                ${isScroll ? `
                  ${s.mode === 'exam' ? `
                    <div class="flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-sky-50/90 dark:bg-sky-950/40 border border-sky-200/80 dark:border-sky-800/70 text-[11px] font-semibold text-sky-900 dark:text-sky-200 select-none">
                      <svg class="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg>
                      <span class="truncate font-mono">Bảo mật đề thi · ${esc(state.user ? state.user.sbd : 'DKS')} · ${esc(state.user ? state.user.name : 'Thí sinh')}${state.user && state.user.email ? ' · ' + esc(state.user.email) : ''} · ${new Date().toLocaleTimeString('vi-VN')} ${new Date().toLocaleDateString('vi-VN')}</span>
                    </div>
                  ` : ''}

                  ${groups.map((g, gi) => {
                    const pRoman = roman[gi] || String(gi + 1);
                    return `
                      <div class="space-y-3.5 ${gi > 0 ? 'pt-2' : ''}">
                        <div class="flex items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-gradient-to-r from-sky-50 to-white dark:from-slate-800/90 dark:to-slate-900/70 border border-sky-200/70 dark:border-slate-700/80">
                          <div class="flex items-center gap-2">
                            <span class="w-1.5 h-5 rounded-full bg-sky-600 shrink-0"></span>
                            <h2 class="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-knavy dark:text-sky-200">Phần ${pRoman} · ${g.label}</h2>
                          </div>
                          <span class="font-mono text-[11px] font-bold text-sky-700 dark:text-sky-300 bg-sky-100/80 dark:bg-sky-950/60 px-2.5 py-0.5 rounded-full">${g.items.length} câu</span>
                        </div>
                        ${g.items.map(({ item, idx }) => renderQuestionCardHtml(item, idx, false)).join('')}
                      </div>
                    `;
                  }).join('')}

                  <!-- Bottom Submit Summary Card -->
                  <div class="glass-panel rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-sky-200/80 dark:border-slate-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div class="text-xs sm:text-sm text-slate-700 dark:text-slate-200">
                      Đã hoàn thành <strong id="bottomSubmitProgressText" class="font-mono text-sky-700 dark:text-sky-300">${answeredCount}/${activeTotalQ}</strong> câu hỏi. Hãy kiểm tra lại trước khi nộp bài.
                    </div>
                    <div class="flex items-center gap-2 shrink-0">
                      <button type="button" id="scrollTopExamBtn" class="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">↑ Lên đầu</button>
                      <button type="button" id="bottomSubmitExamBtn" class="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-extrabold shadow-sm transition-colors">Hoàn tất &amp; Nộp bài →</button>
                    </div>
                  </div>
                ` : renderQuestionCardHtml(q, s.currentIndex, true)}
              </div>

              <!-- Sticky Question Palette Sidebar -->
              <div id="examSidebarSlot" class="lg:col-span-4">
                <aside id="examSidebarPanel" class="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto custom-scroll glass-panel rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-sky-100 dark:border-slate-800 shadow-sm space-y-4">
                <div class="flex items-center justify-between">
                  <h2 class="text-xs font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">Phiếu điều hướng</h2>
                  <span id="examProgressText" class="font-mono text-xs font-extrabold text-slate-800 dark:text-slate-100">${answeredCount}/${activeTotalQ} đã làm</span>
                </div>

                <div class="w-full bg-slate-100 dark:bg-slate-800 h-2 rounded-full overflow-hidden">
                  <div id="examProgressBar" class="bg-sky-600 h-full rounded-full transition-all duration-300" style="width: ${Math.round((answeredCount / activeTotalQ) * 100)}%"></div>
                </div>

                <div class="space-y-3">
                  ${(() => {
                    const renderBtn = ({ item, idx }, muted = false) => {
                      const answered = isQuestionAnswered(item, s.answers[item.id]);
                      const flagged = Boolean(s.flags[item.id]);
                      const current = idx === s.currentIndex;
                      let cls = muted
                        ? 'bg-slate-100/60 dark:bg-slate-800/40 text-slate-400 dark:text-slate-500 border-dashed border-slate-200 dark:border-slate-700 opacity-65'
                        : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200/80 dark:border-slate-700 hover:border-sky-300';
                      if (!muted && answered) cls = 'bg-emerald-500 text-white border-emerald-600 shadow-sm';
                      if (!muted && flagged) cls = 'bg-amber-400 text-knavy border-amber-500 shadow-sm';
                      if (current) cls += ' ring-2 ring-sky-500 ring-offset-1 dark:ring-offset-slate-900 opacity-100';
                      return `<button type="button" data-jump-q="${idx}" class="jump-q-btn h-8 rounded-lg font-mono text-[11px] font-extrabold border transition-all ${cls}">${idx + 1}</button>`;
                    };
                    return groups.map((g, gi) => {
                      const pRoman = roman[gi] || String(gi + 1);
                      if (g.type === 'tf' && hasElective) {
                        const chungItems = g.items.filter(x => getTfTrack(x.item) !== 'cs' && getTfTrack(x.item) !== 'ict');
                        const csItems = g.items.filter(x => getTfTrack(x.item) === 'cs');
                        const ictItems = g.items.filter(x => getTfTrack(x.item) === 'ict');
                        const activePartItems = [...chungItems, ...(s.tinTrack === 'ict' ? ictItems : csItems)];
                        const partDone = activePartItems.filter(x => isQuestionAnswered(x.item, s.answers[x.item.id])).length;
                        const allDone = partDone === activePartItems.length && activePartItems.length > 0;
                        return `
                          <div class="space-y-2.5 ${gi > 0 ? 'pt-3 border-t border-slate-100 dark:border-slate-800' : ''}">
                            <div class="flex items-center justify-between gap-2">
                              <span class="text-[10px] font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">Phần ${pRoman} · Đúng / Sai</span>
                              <span data-part-progress="tf" class="part-progress-badge px-2 py-0.5 rounded-full font-mono text-[10px] font-extrabold ${allDone ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300' : 'bg-sky-50 dark:bg-slate-800 text-sky-700 dark:text-sky-300'}">${partDone}/${activePartItems.length}</span>
                            </div>

                            <div class="space-y-1.5">
                              <div class="flex items-center justify-between text-[10px] font-bold text-slate-600 dark:text-slate-300">
                                <span>A. Phần chung (Bắt buộc)</span>
                                <span class="font-mono text-slate-500">${chungItems.length} câu</span>
                              </div>
                              <div class="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-6 gap-1.5">
                                ${chungItems.map(x => renderBtn(x, false)).join('')}
                              </div>
                            </div>

                            <div class="p-2.5 rounded-xl bg-sky-50/70 dark:bg-slate-800/70 border border-sky-200/80 dark:border-slate-700 space-y-2">
                              <div class="text-[10px] font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">B. Phần riêng (Chọn 1 trong 2)</div>
                              <div class="grid grid-cols-2 gap-1.5">
                                <button type="button" data-switch-track="cs" class="switch-tin-track-btn py-1.5 px-2 rounded-lg text-[10px] font-extrabold border transition-all ${s.tinTrack === 'cs' ? 'bg-sky-600 text-white border-sky-600 shadow-sm' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-sky-400'}">Khoa học MT (CS)</button>
                                <button type="button" data-switch-track="ict" class="switch-tin-track-btn py-1.5 px-2 rounded-lg text-[10px] font-extrabold border transition-all ${s.tinTrack === 'ict' ? 'bg-sky-600 text-white border-sky-600 shadow-sm' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-sky-400'}">Tin học ƯD (ICT)</button>
                              </div>

                              <div class="space-y-1">
                                <div class="flex items-center justify-between text-[10px] font-bold ${s.tinTrack === 'cs' ? 'text-sky-800 dark:text-sky-300' : 'text-slate-400'}">
                                  <span>Định hướng CS</span>
                                  <span>${s.tinTrack === 'cs' ? 'Đang làm' : 'Bỏ trống'}</span>
                                </div>
                                <div class="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-6 gap-1.5">
                                  ${csItems.map(x => renderBtn(x, s.tinTrack !== 'cs')).join('')}
                                </div>
                              </div>

                              <div class="space-y-1 pt-1 border-t border-sky-200/60 dark:border-slate-700/70">
                                <div class="flex items-center justify-between text-[10px] font-bold ${s.tinTrack === 'ict' ? 'text-sky-800 dark:text-sky-300' : 'text-slate-400'}">
                                  <span>Định hướng ICT</span>
                                  <span>${s.tinTrack === 'ict' ? 'Đang làm' : 'Bỏ trống'}</span>
                                </div>
                                <div class="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-6 gap-1.5">
                                  ${ictItems.map(x => renderBtn(x, s.tinTrack !== 'ict')).join('')}
                                </div>
                              </div>
                            </div>
                          </div>
                        `;
                      }
                      const partDone = g.items.filter(x => isQuestionAnswered(x.item, s.answers[x.item.id])).length;
                      const allDone = partDone === g.items.length && g.items.length > 0;
                      return `
                        <div class="space-y-2 ${gi > 0 ? 'pt-3 border-t border-slate-100 dark:border-slate-800' : ''}">
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-[10px] font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">Phần ${pRoman} · ${g.label}</span>
                            <span data-part-progress="${g.type}" class="part-progress-badge px-2 py-0.5 rounded-full font-mono text-[10px] font-extrabold ${allDone ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300' : 'bg-sky-50 dark:bg-slate-800 text-sky-700 dark:text-sky-300'}">${partDone}/${g.items.length}</span>
                          </div>
                          <div class="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-6 gap-1.5">
                            ${g.items.map(x => renderBtn(x, false)).join('')}
                          </div>
                        </div>
                      `;
                    }).join('');
                  })()}
                </div>

                <div class="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    <span class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block"></span>Đã làm</span>
                    <span class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-amber-400 inline-block"></span>Gắn cờ</span>
                    <span class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-slate-200 dark:bg-slate-700 inline-block"></span>Chưa làm</span>
                  </div>
                  <p class="hidden lg:block text-[11px] text-slate-500 dark:text-slate-400">
                    ${isScroll
                      ? 'Chạm số câu để cuộn nhanh tới câu đó · Có thể chuyển sang chế độ Từng câu ở thanh trên.'
                      : 'Phím tắt: <kbd class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">←</kbd> <kbd class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">→</kbd> chuyển câu · <kbd class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">1–4</kbd> chọn đáp án'}
                  </p>
                </div>

                <!-- Built-in Quick Scratchpad -->
                <div class="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <div class="flex items-center justify-between">
                    <label for="examScratchpadInput" class="text-[11px] font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">Giấy nháp nhanh</label>
                    <button type="button" id="clearScratchpadBtn" class="text-[11px] font-semibold text-slate-500 hover:text-rose-600">Xóa nháp</button>
                  </div>
                  <textarea id="examScratchpadInput" rows="3" placeholder="Ghi nháp công thức, bước tính nhanh ngay tại đây..." class="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-sky-50/40 dark:bg-slate-800/70 text-xs font-mono text-slate-800 dark:text-slate-100 outline-none focus:border-sky-400">${esc(state.examScratchpad || '')}</textarea>
                </div>
                </aside>
              </div>
            </div>
          </div>
        `;

        // Bind question input listeners (all cards in scroll mode, or single card)
        if (isScroll) {
          s.exam.questions.forEach((item, idx) => {
            const areaEl = document.getElementById(`questionAnswerArea-${idx}`);
            if (areaEl) bindQuestionInputListeners(item, areaEl, idx);
            if (s.mode === 'practice') {
              const pEl = document.getElementById(`q-practice-${idx}`);
              if (pEl) bindPracticePanelEvents(pEl, item, s, idx);
            }
          });
        } else {
          const areaEl = document.getElementById(`questionAnswerArea-${s.currentIndex}`);
          if (areaEl) bindQuestionInputListeners(q, areaEl, s.currentIndex);
          if (s.mode === 'practice') {
            const pEl = document.getElementById(`q-practice-${s.currentIndex}`);
            if (pEl) bindPracticePanelEvents(pEl, q, s, s.currentIndex);
          }
        }

        renderMathInContainer(root);

        // View mode switcher (Cuộn liên tục | Từng câu)
        root.querySelectorAll('.exam-view-mode-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const nextMode = btn.dataset.examView;
            if (!nextMode || s.viewMode === nextMode) return;
            s.viewMode = nextMode;
            saveExamAutosave();
            renderExamRoom(root);
            if (nextMode === 'scroll') {
              const card = document.getElementById(`exam-q-card-${s.currentIndex}`);
              if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } else {
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          });
        });

        // Per-question Flag button (in-place update, zero scroll jump)
        root.querySelectorAll('.flag-question-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.flagQ);
            const item = s.exam.questions[idx];
            if (!item) return;
            s.flags[item.id] = !s.flags[item.id];
            s.currentIndex = idx;
            const flagged = Boolean(s.flags[item.id]);
            btn.textContent = flagged ? '★ Đã gắn cờ' : '☆ Gắn cờ';
            btn.className = `flag-question-btn px-3 py-1 rounded-lg text-xs font-bold border transition-colors ${
              flagged
                ? 'bg-amber-400 text-knavy border-amber-500 shadow-sm'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-amber-50 dark:hover:bg-slate-800'
            }`;
            saveExamAutosave();
            syncExamProgressBadge();
          });
        });

        root.querySelectorAll('.zoom-img-btn').forEach(btn => btn.addEventListener('click', () => openImageLightbox(btn.dataset.zoomImg)));

        const prevBtn = document.getElementById('prevQBtn');
        if (prevBtn) prevBtn.addEventListener('click', () => { if (s.currentIndex > 0) { s.currentIndex--; renderExamRoom(root); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
        const nextBtn = document.getElementById('nextQBtn');
        if (nextBtn) nextBtn.addEventListener('click', () => { if (s.currentIndex < totalQ - 1) { s.currentIndex++; renderExamRoom(root); window.scrollTo({ top: 0, behavior: 'smooth' }); } else confirmSubmitExam(); });

        // Sidebar Jump buttons: smooth scroll in scroll mode, switch card in single mode
        root.querySelectorAll('.jump-q-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.jumpQ);
            s.currentIndex = idx;
            if (isScroll) {
              syncExamProgressBadge();
              const card = document.getElementById(`exam-q-card-${idx}`);
              if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } else {
              renderExamRoom(root);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          });
        });

        root.querySelectorAll('.switch-tin-track-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const targetTrack = btn.dataset.switchTrack;
            if (!targetTrack || s.tinTrack === targetTrack) return;
            const prevTrack = s.tinTrack;
            s.exam.questions.forEach(item => {
              if (getTfTrack(item) === prevTrack) {
                delete s.answers[item.id];
                delete s.flags[item.id];
              }
            });
            s.tinTrack = targetTrack;
            const firstNew = s.exam.questions.findIndex(item => getTfTrack(item) === targetTrack);
            if (firstNew >= 0 && getTfTrack(q) === prevTrack) s.currentIndex = firstNew;
            saveExamAutosave();
            showToast(`Đã chọn ${tinTrackLabel(targetTrack)} (định hướng còn lại sẽ bỏ trống).`, 'info');
            renderExamRoom(root);
            if (isScroll && firstNew >= 0) {
              const card = document.getElementById(`exam-q-card-${firstNew}`);
              if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          });
        });

        document.getElementById('submitExamBtn').addEventListener('click', confirmSubmitExam);
        const botSubBtn = document.getElementById('bottomSubmitExamBtn');
        if (botSubBtn) botSubBtn.addEventListener('click', confirmSubmitExam);
        const topBtn = document.getElementById('scrollTopExamBtn');
        if (topBtn) topBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

        const fDec = document.getElementById('fontDecBtn');
        const fInc = document.getElementById('fontIncBtn');
        if (fDec) fDec.addEventListener('click', () => {
          state.examFontSize = Math.max(13, state.examFontSize - 2);
          root.querySelectorAll('.exam-question-text').forEach(el => { el.style.fontSize = state.examFontSize + 'px'; });
        });
        if (fInc) fInc.addEventListener('click', () => {
          state.examFontSize = Math.min(24, state.examFontSize + 2);
          root.querySelectorAll('.exam-question-text').forEach(el => { el.style.fontSize = state.examFontSize + 'px'; });
        });

        const fsBtn = document.getElementById('fullscreenExamBtn');
        if (fsBtn) {
          fsBtn.addEventListener('click', () => {
            if (s.mode === 'exam') {
              if (!isDocFullscreen()) requestExamFullscreen();
              else showToast('Chế độ toàn màn hình chỉ tự động thoát sau khi nộp bài.', 'info');
            } else {
              if (!isDocFullscreen()) requestExamFullscreen();
              else exitExamFullscreen();
            }
          });
        }
        const scratchEl = document.getElementById('examScratchpadInput');
        if (scratchEl) scratchEl.addEventListener('input', e => { state.examScratchpad = e.target.value; });
        const clearScratchBtn = document.getElementById('clearScratchpadBtn');
        if (clearScratchBtn) clearScratchBtn.addEventListener('click', () => {
          state.examScratchpad = '';
          if (scratchEl) scratchEl.value = '';
        });
        document.getElementById('exitExamBtn').addEventListener('click', () => {
          openConfirm('Rời phòng thi?', 'Tiến trình bài thi hiện tại sẽ chưa được chấm điểm. Tiếp tục?', () => {
            clearInterval(timerInterval);
            clearExamAutosave();
            if (state.examSession) state.examSession.allowExitFullscreen = true;
            state.examSession = null;
            exitExamFullscreen();
            navigate('dashboard');
          });
        });

        // Bulletproof Sticky Right Sidebar (works in normal & fullscreen modes across all browsers)
        if (typeof window.__dkExamStickyCleanup === 'function') {
          window.__dkExamStickyCleanup();
          window.__dkExamStickyCleanup = null;
        }
        const syncExamStickySidebar = () => {
          const slot = document.getElementById('examSidebarSlot');
          const panel = document.getElementById('examSidebarPanel');
          if (!slot || !panel) return;
          if (window.innerWidth < 1024) {
            panel.style.position = '';
            panel.style.top = '';
            panel.style.left = '';
            panel.style.width = '';
            panel.style.maxHeight = '';
            panel.style.overflowY = '';
            panel.style.zIndex = '';
            slot.style.minHeight = '';
            return;
          }
          const siteHeader = document.getElementById('siteHeader');
          const topOffset = (siteHeader && siteHeader.offsetParent !== null) ? (siteHeader.offsetHeight + 12) : 16;
          const slotRect = slot.getBoundingClientRect();
          if (slotRect.top < topOffset) {
            slot.style.minHeight = panel.offsetHeight + 'px';
            panel.style.position = 'fixed';
            panel.style.top = topOffset + 'px';
            panel.style.left = slotRect.left + 'px';
            panel.style.width = slotRect.width + 'px';
            panel.style.maxHeight = `calc(100vh - ${topOffset + 16}px)`;
            panel.style.overflowY = 'auto';
            panel.style.zIndex = '30';
          } else {
            panel.style.position = '';
            panel.style.top = '';
            panel.style.left = '';
            panel.style.width = '';
            panel.style.maxHeight = '';
            panel.style.overflowY = '';
            panel.style.zIndex = '';
            slot.style.minHeight = '';
          }
        };
        let stickyRaf = 0;
        const scheduleStickySync = () => {
          if (stickyRaf) return;
          stickyRaf = requestAnimationFrame(() => {
            stickyRaf = 0;
            syncExamStickySidebar();
          });
        };
        window.addEventListener('scroll', scheduleStickySync, { passive: true });
        document.addEventListener('scroll', scheduleStickySync, { passive: true, capture: true });
        window.addEventListener('resize', scheduleStickySync, { passive: true });
        document.addEventListener('fullscreenchange', scheduleStickySync);
        document.addEventListener('webkitfullscreenchange', scheduleStickySync);
        window.__dkExamStickyCleanup = () => {
          window.removeEventListener('scroll', scheduleStickySync);
          document.removeEventListener('scroll', scheduleStickySync, true);
          window.removeEventListener('resize', scheduleStickySync);
          document.removeEventListener('fullscreenchange', scheduleStickySync);
          document.removeEventListener('webkitfullscreenchange', scheduleStickySync);
          if (stickyRaf) cancelAnimationFrame(stickyRaf);
        };
        syncExamStickySidebar();
        requestAnimationFrame(syncExamStickySidebar);
      }

      function renderQuestionInput(q, userAns, examTerm = 'thpt', qIdx = 0) {
        const letters = ['A', 'B', 'C', 'D'];
        if (q.type === 'mcq') {
          return `<div class="space-y-2">${q.options.map((opt, idx) => {
            const selected = userAns !== undefined && Number(userAns) === idx;
            return `<button type="button" data-mcq="${idx}" class="mcq-opt w-full text-left p-3.5 sm:p-4 rounded-xl border-2 transition-all flex items-center gap-3 ${
              selected ? 'border-kskyDark bg-sky-50 dark:bg-sky-950/50 text-knavy dark:text-white' : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
            }"><span class="w-7 h-7 sm:w-8 sm:h-8 rounded-full font-mono text-xs font-bold flex items-center justify-center shrink-0 ${
              selected ? 'bg-kskyDark text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }">${letters[idx]}</span><span class="text-sm sm:text-base font-medium">${renderOptHtml(opt)}</span></button>`;
          }).join('')}</div>`;
        }
        if (q.type === 'multi') {
          const picked = Array.isArray(userAns) ? userAns.map(Number) : [];
          return `<div class="space-y-2.5"><p class="text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50/80 dark:bg-indigo-950/40 px-3 py-2 rounded-xl border border-indigo-200/70 dark:border-indigo-800">Chọn TẤT CẢ phương án đúng (có từ 2 đáp án đúng trở lên — chuẩn H-SCA):</p>${(q.options || []).map((opt, idx) => {
            const selected = picked.includes(idx);
            return `<button type="button" data-multi="${idx}" class="multi-opt w-full text-left p-3.5 sm:p-4 rounded-xl border-2 transition-all flex items-center gap-3 ${
              selected ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/50 text-knavy dark:text-white' : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
            }"><span class="w-7 h-7 rounded-lg font-mono text-xs font-extrabold flex items-center justify-center shrink-0 border-2 ${
              selected ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white dark:bg-slate-800 text-slate-500 border-slate-300 dark:border-slate-600'
            }">${selected ? '✓' : letters[idx]}</span><span class="text-sm sm:text-base font-medium"><strong class="font-mono mr-1.5">${letters[idx]}.</strong>${renderRichMathHtml(opt)}</span></button>`;
          }).join('')}</div>`;
        }
        if (q.type === 'match') {
          const ansObj = userAns || {};
          const pairs = q.pairs || [];
          const rightOpts = q.rightOptions || pairs.map(p => p.right);
          return `<div class="space-y-3">
            <p class="text-xs font-semibold text-sky-800 dark:text-sky-300 bg-sky-50/80 dark:bg-sky-950/40 px-3 py-2 rounded-xl border border-sky-200/70 dark:border-sky-800">Ghép mỗi ý ở Cột I (1–4) với một phương án tương ứng ở Cột II (A–D) — Chuẩn V-SAT (1,5đ / cặp đúng, tối đa 6đ):</p>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div class="space-y-2">
                <div class="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">Cột I · Mệnh đề cần ghép</div>
                ${pairs.map((p, idx) => {
                  const chosen = ansObj[idx] || '';
                  return `<div class="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 space-y-2">
                    <div class="text-sm font-medium text-slate-800 dark:text-slate-100"><strong class="font-mono text-sky-700 dark:text-sky-300 mr-1.5">${idx + 1}.</strong>${esc(p.left)}</div>
                    <div class="flex items-center gap-1.5">
                      <span class="text-[11px] text-slate-500 font-semibold mr-1">Ghép với:</span>
                      ${letters.slice(0, rightOpts.length).map(L => `<button type="button" data-match-idx="${idx}" data-match-val="${L}" class="match-btn w-8 h-8 rounded-lg font-mono text-xs font-extrabold border transition-all ${chosen === L ? 'bg-sky-600 text-white border-sky-600 shadow-xs' : 'bg-slate-50 dark:bg-slate-900 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:border-sky-400'}">${L}</button>`).join('')}
                    </div>
                  </div>`;
                }).join('')}
              </div>
              <div class="space-y-2">
                <div class="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">Cột II · Phương án đối chiếu</div>
                ${rightOpts.map((txt, idx) => `<div class="p-3 rounded-xl border border-sky-100 dark:border-slate-700 bg-sky-50/50 dark:bg-slate-800/50 text-sm text-slate-800 dark:text-slate-200 flex items-start gap-2"><span class="w-6 h-6 rounded-md bg-knavy text-white font-mono text-xs font-extrabold flex items-center justify-center shrink-0">${letters[idx]}</span><span>${esc(txt)}</span></div>`).join('')}
              </div>
            </div>
          </div>`;
        }
        if (q.type === 'tf') {
          const ansObj = (userAns && typeof userAns === 'object') ? userAns : {};
          const labels = ['a', 'b', 'c', 'd'];
          const totalSt = (q.statements || []).length;
          const pickedSt = Object.keys(ansObj).filter(k => ansObj[k] === true || ansObj[k] === false).length;
          const tfHint = examTerm === 'vsat'
            ? 'Chọn Đúng hoặc Sai cho 4 tiểu mục (Chuẩn V-SAT: 1 ý = 1đ · 2 ý = 2đ · 3 ý = 3đ · 4 ý = 6đ)'
            : 'Chọn Đúng hoặc Sai cho 4 ý (4 ý: 1,0đ · 3 ý: 0,5đ · 2 ý: 0,25đ · 1 ý: 0,1đ)';
          const badgeCls = pickedSt === totalSt && totalSt > 0
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
            : (pickedSt > 0
              ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800'
              : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700');
          return `<div class="space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-1">
              <p class="text-xs text-slate-600 dark:text-slate-300">${tfHint}</p>
              <div class="flex items-center gap-2">
                <span class="px-2.5 py-1 rounded-lg text-[11px] font-bold border ${badgeCls}">Đã chọn ${pickedSt}/${totalSt} ý</span>
                ${pickedSt > 0 ? `<button type="button" class="btn-reset-tf px-2.5 py-1 rounded-lg text-[11px] font-bold text-slate-500 hover:text-rose-600 border border-slate-200 dark:border-slate-700 hover:border-rose-300 dark:hover:border-rose-700 transition-colors">Chọn lại</button>` : ''}
              </div>
            </div>
            ${q.statements.map((st, idx) => {
            const val = ansObj[idx];
            const rowCls = val === true
              ? 'border-emerald-300 bg-emerald-50/40 dark:border-emerald-800/80 dark:bg-emerald-950/20'
              : (val === false
                ? 'border-rose-300 bg-rose-50/40 dark:border-rose-800/80 dark:bg-rose-950/20'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/40 hover:border-sky-300 dark:hover:border-slate-600');
            return `<div class="p-3 sm:p-3.5 rounded-xl border-2 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${rowCls}">
              <div class="text-sm sm:text-[15px] font-medium text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line"><strong class="inline-flex items-center justify-center w-6 h-6 rounded-md bg-sky-100 dark:bg-sky-950/70 font-mono text-xs font-extrabold text-kskyDark dark:text-ksky mr-2 align-middle">${labels[idx]})</strong>${renderRichMathHtml(st.text)}</div>
              <div class="flex items-center gap-2 shrink-0 self-end sm:self-center">
                <button type="button" data-tf-idx="${idx}" data-tf-val="true" aria-pressed="${val === true}" class="tf-btn min-w-[82px] px-3 py-2 rounded-xl text-xs font-extrabold border-2 transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5 ${val === true ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm shadow-emerald-600/25' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-600 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300'}">${val === true ? '✓ ' : ''}Đúng</button>
                <button type="button" data-tf-idx="${idx}" data-tf-val="false" aria-pressed="${val === false}" class="tf-btn min-w-[82px] px-3 py-2 rounded-xl text-xs font-extrabold border-2 transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5 ${val === false ? 'bg-rose-600 text-white border-rose-600 shadow-sm shadow-rose-600/25' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-600 hover:border-rose-400 hover:text-rose-700 dark:hover:text-rose-300'}">${val === false ? '✕ ' : ''}Sai</button>
              </div>
            </div>`;
          }).join('')}</div>`;
        }
        if (q.type === 'short') {
          return `<div class="space-y-2 max-w-sm"><label for="shortAnswerInput-${qIdx}" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Nhập đáp số ngắn (dùng dấu phẩy hoặc dấu chấm đều được):</label><input type="text" id="shortAnswerInput-${qIdx}" maxlength="10" value="${esc(userAns || '')}" placeholder="VD: 12 hoặc 0,47" class="short-answer-input w-full px-4 py-2.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-base sm:text-lg font-bold tracking-wider focus:border-kskyDark outline-none" /></div>`;
        }
        if (q.type === 'essay') {
          const val = String(userAns || '');
          const words = val.trim() ? val.trim().split(/\s+/).length : 0;
          return `<div class="space-y-2"><div class="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300"><span>Soạn thảo bài làm tự luận:</span><span class="essay-word-count font-mono font-semibold">${words} từ</span></div><textarea id="essayAnswerInput-${qIdx}" rows="6" placeholder="Nhập bài làm của bạn tại đây..." class="essay-answer-input w-full p-3.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm leading-relaxed focus:border-kskyDark outline-none">${esc(val)}</textarea></div>`;
        }
        return '';
      }

      function syncExamProgressBadge() {
        const s = state.examSession;
        if (!s) return;
        const hasElective = hasTinElectiveTracks(s.exam);
        const activeQs = hasElective ? s.exam.questions.filter(item => !isSkippedTrackQuestion(item, s.tinTrack)) : s.exam.questions;
        const total = activeQs.length || s.exam.questions.length;
        const done = activeQs.filter(item => isQuestionAnswered(item, s.answers[item.id])).length;
        const txt = document.getElementById('examProgressText');
        const bar = document.getElementById('examProgressBar');
        const botTxt = document.getElementById('bottomSubmitProgressText');
        if (txt) txt.textContent = `${done}/${total} đã làm`;
        if (bar) bar.style.width = `${Math.round((done / total) * 100)}%`;
        if (botTxt) botTxt.textContent = `${done}/${total}`;

        // Update all part progress badges
        document.querySelectorAll('.part-progress-badge[data-part-progress]').forEach(badge => {
          const pType = badge.dataset.partProgress;
          const partItems = activeQs.filter(item => (item.type || 'mcq') === pType);
          const pDone = partItems.filter(item => isQuestionAnswered(item, s.answers[item.id])).length;
          const pAll = pDone === partItems.length && partItems.length > 0;
          badge.textContent = `${pDone}/${partItems.length}`;
          badge.className = `part-progress-badge px-2 py-0.5 rounded-full font-mono text-[10px] font-extrabold ${
            pAll ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300' : 'bg-sky-50 dark:bg-slate-800 text-sky-700 dark:text-sky-300'
          }`;
        });

        // Sync every sidebar question button state
        document.querySelectorAll('.jump-q-btn[data-jump-q]').forEach(btn => {
          const idx = Number(btn.dataset.jumpQ);
          const item = s.exam.questions[idx];
          if (!item) return;
          const muted = hasElective && isSkippedTrackQuestion(item, s.tinTrack);
          const answered = isQuestionAnswered(item, s.answers[item.id]);
          const flagged = Boolean(s.flags[item.id]);
          const current = idx === s.currentIndex;
          let cls = muted
            ? 'bg-slate-100/60 dark:bg-slate-800/40 text-slate-400 dark:text-slate-500 border-dashed border-slate-200 dark:border-slate-700 opacity-65'
            : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200/80 dark:border-slate-700 hover:border-sky-300';
          if (!muted && answered) cls = 'bg-emerald-500 text-white border-emerald-600 shadow-sm';
          if (!muted && flagged) cls = 'bg-amber-400 text-knavy border-amber-500 shadow-sm';
          if (current) cls += ' ring-2 ring-sky-500 ring-offset-1 dark:ring-offset-slate-900 opacity-100';
          btn.className = `jump-q-btn h-8 rounded-lg font-mono text-[11px] font-extrabold border transition-all ${cls}`;
        });
      }

      function bindQuestionInputListeners(q, containerEl, qIdx = 0) {
        const s = state.examSession;
        const root = document.getElementById('appMain');
        const area = containerEl || document.getElementById(`questionAnswerArea-${qIdx}`) || root;
        const refreshCardInPlace = () => {
          s.currentIndex = qIdx;
          saveExamAutosave();
          area.innerHTML = renderQuestionInput(q, s.answers[q.id], s.exam.term, qIdx);
          bindQuestionInputListeners(q, area, qIdx);
          renderMathInContainer(area);
          syncExamProgressBadge();
        };

        if (q.type === 'mcq') {
          area.querySelectorAll('.mcq-opt').forEach(btn => btn.addEventListener('click', () => {
            s.answers[q.id] = Number(btn.dataset.mcq);
            refreshCardInPlace();
          }));
        } else if (q.type === 'multi') {
          area.querySelectorAll('.multi-opt').forEach(btn => btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.multi);
            const cur = Array.isArray(s.answers[q.id]) ? [...s.answers[q.id]] : [];
            const pos = cur.indexOf(idx);
            if (pos >= 0) cur.splice(pos, 1);
            else cur.push(idx);
            s.answers[q.id] = cur.sort((a, b) => a - b);
            refreshCardInPlace();
          }));
        } else if (q.type === 'match') {
          area.querySelectorAll('.match-btn').forEach(btn => btn.addEventListener('click', () => {
            if (!s.answers[q.id]) s.answers[q.id] = {};
            s.answers[q.id][Number(btn.dataset.matchIdx)] = btn.dataset.matchVal;
            refreshCardInPlace();
          }));
        } else if (q.type === 'tf') {
          const hasElective = hasTinElectiveTracks(s.exam);
          area.querySelectorAll('.tf-btn').forEach(btn => btn.addEventListener('click', () => {
            let trackChanged = false;
            if (hasElective && isSkippedTrackQuestion(q, s.tinTrack)) {
              const newTr = getTfTrack(q);
              const oldTr = s.tinTrack;
              s.exam.questions.forEach(item => {
                if (getTfTrack(item) === oldTr) { delete s.answers[item.id]; delete s.flags[item.id]; }
              });
              s.tinTrack = newTr;
              trackChanged = true;
              showToast(`Đã chuyển sang ${tinTrackLabel(newTr)}.`, 'info');
            }
            if (!s.answers[q.id] || typeof s.answers[q.id] !== 'object') s.answers[q.id] = {};
            const stIdx = Number(btn.dataset.tfIdx);
            const nextVal = btn.dataset.tfVal === 'true';
            if (s.answers[q.id][stIdx] === nextVal) {
              delete s.answers[q.id][stIdx];
            } else {
              s.answers[q.id][stIdx] = nextVal;
            }
            if (trackChanged) {
              s.currentIndex = qIdx;
              saveExamAutosave();
              renderExamRoom(root);
            } else {
              refreshCardInPlace();
            }
          }));
          const resetBtn = area.querySelector('.btn-reset-tf');
          if (resetBtn) {
            resetBtn.addEventListener('click', () => {
              delete s.answers[q.id];
              refreshCardInPlace();
            });
          }
        } else if (q.type === 'short') {
          const inp = area.querySelector('.short-answer-input');
          if (inp) inp.addEventListener('input', e => {
            s.answers[q.id] = e.target.value;
            s.currentIndex = qIdx;
            saveExamAutosave();
            syncExamProgressBadge();
          });
        } else if (q.type === 'essay') {
          const ta = area.querySelector('.essay-answer-input');
          if (ta) ta.addEventListener('input', e => {
            s.answers[q.id] = e.target.value;
            s.currentIndex = qIdx;
            saveExamAutosave();
            const el = area.querySelector('.essay-word-count');
            if (el) el.textContent = `${e.target.value.trim() ? e.target.value.trim().split(/\s+/).length : 0} từ`;
            syncExamProgressBadge();
          });
        }
      }

      function confirmSubmitExam() {
        const s = state.examSession;
        const hasElective = hasTinElectiveTracks(s.exam);
        const activeQs = hasElective ? s.exam.questions.filter(q => !isSkippedTrackQuestion(q, s.tinTrack)) : s.exam.questions;
        const unanswered = activeQs.filter(q => !isQuestionAnswered(q, s.answers[q.id])).length;
        const msg = unanswered > 0 ? `Bạn còn ${unanswered} câu chưa trả lời (hoặc chưa chọn đủ 4 ý Đúng/Sai). Xác nhận nộp bài ngay?` : 'Bạn đã hoàn thành tất cả các câu hỏi. Xác nhận nộp bài?';
        openConfirm('Nộp bài thi?', msg, submitExam);
      }

      async function submitExam(opts = {}) {
        clearInterval(timerInterval);
        const s = state.examSession;
        if (!s) return;
        s.allowExitFullscreen = true;
        s.submitting = true;
        syncExamAntiCapture();
        const hasElective = hasTinElectiveTracks(s.exam);
        let activeTinTrack = hasElective ? (s.tinTrack || 'cs') : null;
        if (hasElective) {
          const csAnswered = s.exam.questions.some(q => getTfTrack(q) === 'cs' && isQuestionAnswered(q, s.answers[q.id]));
          const ictAnswered = s.exam.questions.some(q => getTfTrack(q) === 'ict' && isQuestionAnswered(q, s.answers[q.id]));
          if (!csAnswered && ictAnswered) activeTinTrack = 'ict';
          else if (csAnswered && !ictAnswered) activeTinTrack = 'cs';
        }
        // Authoritative Server-Side Grading when running on School-Production MySQL backend
        let serverGradedRes = null;
        if (typeof mysqlApi !== 'undefined' && mysqlApi.ready && s.exam._serverGraded) {
          const sr = await mysqlApi.post(`/api/exams/${encodeURIComponent(s.exam.id)}/submit`, {
            answers: s.answers,
            tinTrack: activeTinTrack || 'cs',
            tabSwitches: s.tabSwitches || 0,
            roomCode: state.activeRoomCode || '',
            mode: s.mode
          });
          if (sr && sr.ok && sr.result && Array.isArray(sr.result.breakdown)) {
            serverGradedRes = sr.result;
            // Hydrate unlocked answers/explanations from server response into s.exam for post-exam review
            const qMap = new Map(sr.result.breakdown.map(b => [b.q.id, b.q]));
            s.exam.questions.forEach((q, idx) => {
              if (qMap.has(q.id)) s.exam.questions[idx] = qMap.get(q.id);
            });
          }
        }
        const gradedQuestions = hasElective
          ? s.exam.questions.filter(q => !isSkippedTrackQuestion(q, activeTinTrack))
          : s.exam.questions;
        let totalEarned = 0, totalMax = 0, addedMistakes = 0, clearedMistakes = 0;
        const breakdown = [];
        gradedQuestions.forEach(q => {
          const srvItem = serverGradedRes ? serverGradedRes.breakdown.find(b => b.q && b.q.id === q.id) : null;
          const res = srvItem ? { earned: srvItem.earned, max: srvItem.max, isFull: srvItem.earned >= srvItem.max } : calcQuestionScore(q, s.answers[q.id], s.exam.term || 'thpt', s.exam.subject || 'toan');
          totalEarned += res.earned;
          totalMax += res.max;
          breakdown.push({ q, userAns: s.answers[q.id], res });
          const tKey = (q.topic || 'Tổng hợp').trim();
          state.topicStats = state.topicStats || {};
          if (!state.topicStats[tKey]) state.topicStats[tKey] = { correct: 0, total: 0, subject: s.exam.subject };
          state.topicStats[tKey].total++;
          if (res.status === 'correct') state.topicStats[tKey].correct++;
          if (res.status !== 'correct' && q.type !== 'essay') {
            if (!state.mistakes.some(m => m.id === q.id)) {
              state.mistakes.unshift({ ...q, subject: s.exam.subject, examTitle: s.exam.title, addedAt: new Date().toLocaleDateString('vi-VN') });
              addedMistakes++;
            }
          } else if (res.status === 'correct' && s.isMistakeDrill) {
            const before = state.mistakes.length;
            state.mistakes = state.mistakes.filter(m => m.id !== q.id);
            if (state.mistakes.length < before) clearedMistakes++;
          }
        });
        const bp = getExamBlueprint(s.exam.term || 'thpt', s.exam.subject || 'toan');
        const scaleMax = bp.scaleMax || 10;
        const rawTotalEarned = Math.round(totalEarned * 10) / 10;
        const rawTotalMax = Math.round(totalMax * 10) / 10;
        const rawScore10 = totalMax > 0 ? Math.round((totalEarned / totalMax) * 10 * 10) / 10 : 0;
        const rawScaled = totalMax > 0 ? (bp.decimals === 0 ? Math.round((totalEarned / totalMax) * scaleMax) : Math.round((totalEarned / totalMax) * scaleMax * 10) / 10) : 0;
        const vCount = s.mode === 'exam' ? (s.tabSwitches || 0) : 0;
        const penaltyRate = (opts.forcedZero || vCount >= 3) ? 1 : (vCount === 2 ? 0.5 : 0);
        const finalEarned = penaltyRate === 1 ? 0 : (penaltyRate === 0.5 ? Math.round(totalEarned * 0.5 * 10) / 10 : rawTotalEarned);
        const score10 = penaltyRate === 1 ? 0 : (penaltyRate === 0.5 ? Math.round(((totalMax > 0 ? (totalEarned / totalMax) * 10 : 0) * 0.5) * 10) / 10 : rawScore10);
        const scaledScore = penaltyRate === 1 ? 0 : (penaltyRate === 0.5 ? (bp.decimals === 0 ? Math.round(rawScaled * 0.5) : Math.round(rawScaled * 0.5 * 10) / 10) : rawScaled);
        const elapsedSec = Math.max(1, Math.round((Date.now() - s.startedAt) / 1000));
        const violationLogs = Array.isArray(s.violationLogs) ? [...s.violationLogs] : [];
        const submissionId = 'sub-' + Date.now();
        const essayItems = breakdown
          .filter(b => b.q.type === 'essay')
          .map((b, idx) => ({
            qId: b.q.id,
            qNum: breakdown.indexOf(b) + 1,
            text: b.q.text,
            max: b.res.max,
            answer: String(b.userAns || '').trim(),
            explanation: b.q.explanation || '',
            teacherScore: null,
            teacherFeedback: ''
          }));
        const hasEssayPending = essayItems.length > 0;
        const essayMax = Math.round(essayItems.reduce((a, b) => a + (Number(b.max) || 0), 0) * 10) / 10;
        const autoMax = Math.round(Math.max(0, rawTotalMax - essayMax) * 10) / 10;
        state.lastResult = {
          submissionId,
          exam: s.exam,
          mode: s.mode || 'exam',
          score10,
          scaleMax,
          scaledScore,
          rawScaled,
          scaleLabel: bp.scaleLabel,
          ruleText: bp.ruleText,
          totalEarned: finalEarned,
          totalMax: rawTotalMax,
          autoEarned: finalEarned,
          autoMax,
          essayMax,
          hasEssayPending,
          essayGraded: false,
          essayItems,
          rawTotalEarned,
          rawScore10,
          penaltyRate,
          violationCount: vCount,
          violationLogs,
          elapsedSec,
          tabSwitches: vCount,
          breakdown,
          tinTrack: activeTinTrack,
          addedMistakes,
          clearedMistakes
        };
        state.history.unshift({
          id: submissionId,
          examId: s.exam.id,
          title: s.exam.title,
          subject: s.exam.subject,
          grade: String(s.exam.grade || '12'),
          term: s.exam.term || 'thpt',
          mode: s.mode || 'exam',
          score10,
          scaleMax,
          scaledScore,
          totalEarned: finalEarned,
          totalMax: rawTotalMax,
          autoEarned: finalEarned,
          autoMax,
          essayMax,
          hasEssayPending,
          essayGraded: false,
          essayItems,
          elapsedSec,
          violationCount: vCount,
          penaltyRate,
          userId: state.user ? state.user.id : 'guest',
          userName: state.user ? state.user.name : 'Khách',
          userEmail: state.user ? (state.user.email || '') : '',
          submittedTs: Date.now(),
          roomCode: state.activeRoomCode || '',
          className: (state.user && state.user.className) || '12A1',
          date: new Date().toLocaleString('vi-VN')
        });
        saveSubmissionToCloud(state.history[0]);
        if (state.user) {
          const acc = state.accounts.find(a => a.id === state.user.id);
          if (acc) {
            const today = new Date().toISOString().slice(0, 10);
            const xpGain = Math.max(10, Math.round(score10 * 10));
            acc.xp = (acc.xp || 0) + xpGain;
            if (acc.lastStudyDay !== today) {
              acc.streak = (acc.streak || 0) + 1;
              acc.lastStudyDay = today;
            }
            state.user = sanitizeSessionUser(acc);
            safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
            safeSet(STORAGE_KEYS.USER, state.user);
            syncCloudUserStats(acc);
          }
        }
        clearExamAutosave();
        safeSet(STORAGE_KEYS.MISTAKES, state.mistakes);
        safeSet(STORAGE_KEYS.HISTORY, state.history.slice(0, 50));
        safeSet(STORAGE_KEYS.TOPIC_STATS, state.topicStats);
        syncCloudPersonalProgress();
        state.examSession = null;
        exitExamFullscreen();
        state.view = 'result';
        updateHeaderUI();
        render();
      }

      // =========================================================
      // 7. VIEW 3: RESULT & DETAILED SOLUTION
      // =========================================================
      function renderResult(root) {
        const r = state.lastResult;
        if (!r) { navigate('dashboard'); return; }
        const correctCount = r.breakdown.filter(b => b.res.status === 'correct').length;

        root.innerHTML = `
          <div class="space-y-6 animate-fade">
            <section class="hero-mesh rounded-3xl text-white p-6 sm:p-7 shadow-lg">
              <div class="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
                <div class="md:col-span-4 text-center md:text-left border-b md:border-b-0 md:border-r border-white/20 pb-5 md:pb-0 md:pr-6">
                  <div class="text-xs font-bold text-sky-100 uppercase tracking-wider">Tổng điểm · ${esc(r.scaleLabel || 'Thang 10 điểm')}</div>
                  <div class="text-4xl sm:text-5xl font-mono font-extrabold text-white mt-1">${r.totalEarned.toFixed(1)}<span class="text-xl text-sky-100 font-semibold"> / ${r.totalMax.toFixed(1)}</span></div>
                  <div class="text-xs text-sky-100 mt-1.5">
                    ${r.scaleMax && r.scaleMax !== 10
                      ? `Quy đổi chuẩn (${r.scaleMax}đ): <strong class="font-mono text-white">${r.scaleMax === 1200 ? Math.round(r.scaledScore || 0) : Number(r.scaledScore || 0).toFixed(1)} / ${r.scaleMax}đ</strong> · Thang 10: <strong class="font-mono text-white">${r.score10.toFixed(1)}đ</strong>`
                      : `Quy đổi thang 10: <strong class="font-mono text-white">${r.score10.toFixed(1)}đ</strong>`}
                  </div>
                  ${r.penaltyRate === 0.5 ? `<div class="mt-2 inline-block px-2.5 py-1 rounded-lg bg-amber-400/95 text-slate-950 text-[11px] font-extrabold">Đã trừ 50% điểm (gốc ${r.rawScore10.toFixed(1)}đ)</div>` : ''}
                  ${r.penaltyRate === 1 ? `<div class="mt-2 inline-block px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-extrabold">0,0đ do vi phạm lần 3 (gốc ${r.rawScore10.toFixed(1)}đ)</div>` : ''}
                </div>
                <div class="md:col-span-8 space-y-3">
                  <h1 class="text-lg sm:text-xl font-bold">${esc(r.exam.title)}</h1>
                  ${r.tinTrack ? `<div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 text-white text-xs font-extrabold border border-white/30">Định hướng đã chọn: ${esc(tinTrackLabel(r.tinTrack))} (định hướng còn lại bỏ trống)</div>` : ''}
                  <div class="grid grid-cols-3 gap-2.5 text-center">
                    <div class="bg-white/15 rounded-xl p-2.5"><div class="font-mono text-lg font-extrabold text-white">${correctCount}/${r.breakdown.length}</div><div class="text-[11px] text-sky-100">Câu trọn điểm</div></div>
                    <div class="bg-white/15 rounded-xl p-2.5"><div class="font-mono text-lg font-extrabold text-white">${formatTime(r.elapsedSec)}</div><div class="text-[11px] text-sky-100">Thời gian làm</div></div>
                    <div class="bg-white/15 rounded-xl p-2.5"><div class="font-mono text-lg font-extrabold text-white">${r.tabSwitches}/3</div><div class="text-[11px] text-sky-100">Vi phạm phòng thi</div></div>
                  </div>
                  <div class="flex flex-wrap gap-2 pt-1">
                    <button type="button" id="retakeBtn" class="px-4 py-2 rounded-xl bg-white text-sky-900 font-bold text-xs sm:text-sm hover:bg-sky-50">Làm lại đề này</button>
                    <button type="button" id="printResultReportBtn" class="px-4 py-2 rounded-xl bg-sky-400/25 hover:bg-sky-400/35 border border-white/40 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-sm">In phiếu kết quả</button>
                    <button type="button" id="exportWordResultBtn" class="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 border border-white/30 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-sm transition-colors">Tải bảng kết quả Word (.docx)</button>
                    <button type="button" id="exportWordExamResultBtn" class="px-4 py-2 rounded-xl bg-blue-500 hover:bg-blue-600 border border-white/30 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-sm transition-colors">Tải đề Word (.docx)</button>
                <button type="button" id="copyZaloResultBtn" class="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs sm:text-sm shadow-sm transition-colors">Sao chép phiếu điểm</button>
                    <button type="button" id="printResultExamBtn" class="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-semibold text-xs sm:text-sm">In đề (PDF)</button>
                    <button type="button" id="copyScoreBtn" class="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-semibold text-xs sm:text-sm">Sao chép kết quả</button>
                    <button type="button" id="backToDashBtn" class="px-4 py-2 rounded-xl border border-white/30 text-white font-semibold text-xs sm:text-sm hover:bg-white/15">Về kho đề</button>
                  </div>
                </div>
              </div>
            </section>

            ${r.hasEssayPending && !r.essayGraded ? `
            <section class="rounded-2xl p-4 sm:p-5 border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div class="space-y-1">
                <div class="text-xs sm:text-sm font-extrabold text-amber-900 dark:text-amber-200">Phần Tự luận (tối đa ${Number(r.essayMax || 0).toFixed(1)}đ) đang chờ Giáo viên chấm điểm</div>
                <p class="text-xs text-amber-800/90 dark:text-amber-200/80 leading-relaxed">Điểm hiển thị hiện tại là điểm phần Trắc nghiệm tạm tính (${Number(r.autoEarned || 0).toFixed(1)}/${Number(r.autoMax || 0).toFixed(1)}đ). Sau khi Giáo viên chấm xong trong mục <strong>Soạn đề → Chấm bài tự luận</strong>, tổng điểm của bạn sẽ tự động cập nhật ở <strong>Kết quả của tôi</strong>.</p>
              </div>
            </section>
            ` : ''}

            ${r.violationCount > 0 ? `
            <!-- Proctoring Violation Record -->
            <section class="rounded-2xl p-5 border-2 ${r.penaltyRate === 1 ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800' : (r.penaltyRate === 0.5 ? 'bg-orange-50/90 dark:bg-orange-950/40 border-orange-300 dark:border-orange-800' : 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800')} space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-sm sm:text-base font-extrabold ${r.penaltyRate === 1 ? 'text-rose-800 dark:text-rose-200' : (r.penaltyRate === 0.5 ? 'text-orange-900 dark:text-orange-200' : 'text-amber-900 dark:text-amber-200')}">
                  Biên bản giám sát phòng thi (${r.violationCount}/3 lần vi phạm)
                </h2>
                <span class="text-xs font-extrabold px-2.5 py-1 rounded-full ${r.penaltyRate === 1 ? 'bg-rose-600 text-white' : (r.penaltyRate === 0.5 ? 'bg-orange-600 text-white' : 'bg-amber-500 text-slate-950')}">
                  ${r.penaltyRate === 1 ? 'Hủy điểm (0,0đ)' : (r.penaltyRate === 0.5 ? 'Trừ 50% tổng điểm' : 'Cảnh cáo (chưa trừ điểm)')}
                </span>
              </div>
              <p class="text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                ${r.penaltyRate === 1
                  ? `Bài làm đạt điểm gốc <strong>${r.rawTotalEarned.toFixed(1)}/${r.totalMax.toFixed(1)}đ</strong> (thang 10: ${r.rawScore10.toFixed(1)}đ), nhưng bị đặt về <strong>0,0 điểm</strong> và tự động thu bài do thoát khỏi phòng thi đến lần thứ 3.`
                  : (r.penaltyRate === 0.5
                    ? `Bài làm đạt điểm gốc <strong>${r.rawTotalEarned.toFixed(1)}/${r.totalMax.toFixed(1)}đ</strong> (thang 10: ${r.rawScore10.toFixed(1)}đ), bị <strong>trừ 50% điểm</strong> còn <strong>${r.totalEarned.toFixed(1)}đ</strong> (thang 10: ${r.score10.toFixed(1)}đ) do vi phạm lần thứ 2.`
                    : 'Bạn bị ghi nhận cảnh cáo lần 1 trong quá trình làm bài (chưa bị trừ điểm). Hãy giữ nguyên chế độ toàn màn hình ở những lần thi tới.')}
              </p>
              <ul class="space-y-1.5 text-xs text-slate-700 dark:text-slate-200">
                ${(r.violationLogs || []).map(v => `
                  <li class="flex flex-wrap items-baseline gap-2 bg-white/80 dark:bg-slate-900/70 px-3 py-2 rounded-xl border border-slate-200/80 dark:border-slate-700">
                    <span class="font-mono font-bold text-rose-700 dark:text-rose-300">Lần ${v.count} (${esc(v.time)})</span>
                    <span class="font-semibold">${esc(v.reason)}</span>
                    <span class="text-slate-500 dark:text-slate-400">→ ${esc(v.penaltyLabel)}</span>
                  </li>
                `).join('')}
              </ul>
            </section>
            ` : ''}

            <!-- Per-Part Scoring Breakdown -->
            <section class="glass-panel rounded-2xl p-4 sm:p-5 border border-sky-100 dark:border-slate-800">
              <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h2 class="text-sm font-extrabold text-slate-900 dark:text-white">Chi tiết điểm theo từng dạng câu hỏi</h2>
                <span class="text-[11px] text-slate-600 dark:text-slate-300">${esc(r.ruleText || getExamBlueprint(r.exam.term, r.exam.subject).ruleText)}</span>
              </div>
              <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                ${[
                  { type: 'mcq', label: 'TN 4 lựa chọn' },
                  { type: 'multi', label: 'TN nhiều đáp án' },
                  { type: 'tf', label: 'Đúng / Sai (4 ý)' },
                  { type: 'match', label: 'Ghép hợp (4 cặp)' },
                  { type: 'short', label: 'Trả lời ngắn' },
                  { type: 'essay', label: 'Tự luận' }
                ].map(p => {
                  const items = r.breakdown.filter(b => b.q.type === p.type);
                  if (!items.length) return '';
                  const earned = items.reduce((a, b) => a + b.res.earned, 0);
                  const max = items.reduce((a, b) => a + b.res.max, 0);
                  return `<div class="p-3 rounded-xl bg-sky-50/70 dark:bg-slate-800/70 border border-sky-100 dark:border-slate-700">
                    <div class="font-bold text-slate-700 dark:text-slate-200">${p.label}</div>
                    <div class="font-mono text-base font-extrabold text-sky-800 dark:text-sky-300 mt-1">${(Math.round(earned * 10) / 10).toFixed(1)} / ${(Math.round(max * 10) / 10).toFixed(1)}đ</div>
                    <div class="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">${items.length} câu hỏi</div>
                  </div>`;
                }).join('')}
              </div>
            </section>

            <section class="space-y-4">
              <h2 class="text-lg font-bold text-knavy dark:text-white">Đáp án &amp; Lời giải chi tiết</h2>
              ${r.breakdown.map((item, idx) => {
                const badge = item.res.status === 'pending'
                  ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200'
                  : (item.res.status === 'correct' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300' : item.res.status === 'partial' ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300' : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300');
                const statusLabel = item.res.status === 'pending'
                  ? `⏳ Chờ GV chấm (tối đa ${item.res.max}đ)`
                  : (item.q.type === 'tf'
                    ? (item.res.rightCount === 4 ? 'Đúng hết 4/4 ý' : (item.res.rightCount === 0 ? 'Sai hết 4/4 ý' : `Đúng ${item.res.rightCount}/4 ý (sai ${item.res.wrongCount} ý)`))
                    : (item.res.status === 'correct' ? 'Đúng' : (item.res.status === 'partial' ? 'Đạt một phần' : 'Sai')));
                const ptsBadge = item.res.status === 'pending' ? statusLabel : `${statusLabel} (+${item.res.earned.toFixed(2)}đ)`;
                return `<article class="glass-panel rounded-2xl p-5 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-2"><span class="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-knavy text-white">Câu ${idx + 1}</span><span class="text-xs font-bold px-2.5 py-1 rounded-lg ${badge}">${ptsBadge}</span></div>
                    <span class="text-xs text-slate-600 dark:text-slate-300">${esc(item.q.topic || '')}</span>
                  </div>
                  <p class="text-sm sm:text-base font-medium whitespace-pre-line">${renderRichMathHtml(item.q.text)}</p>${renderCodeTableHtml(item.q)}${item.q.image ? `<img src="${item.q.image}" alt="Hình câu hỏi" class="mx-auto block my-2 max-h-60 max-w-full h-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-2 object-contain shadow-sm" />` : ''}
                  <div class="text-xs sm:text-sm bg-slate-50 dark:bg-slate-800/70 rounded-xl p-3.5 space-y-1.5">${renderSolutionComparison(item.q, item.userAns)}</div>
                  <div class="text-xs sm:text-sm p-3.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/70 dark:border-sky-900 space-y-2">
                    <div><div class="flex items-center gap-1.5 mb-1"><span class="w-1.5 h-4 rounded-full bg-sky-600"></span><strong class="text-kskyDark dark:text-ksky text-xs uppercase tracking-wide">Lời giải chi tiết</strong></div><div class="dk-solution-body">${renderFormattedExplanation(item.q.explanation || ((item.q.explanationImage || item.q.explanationFile) ? 'Xem tệp/ảnh lời giải đính kèm bên dưới.' : 'Chưa cập nhật.'), item.q)}</div></div>
                    ${item.q.explanationImage ? `
                      <div class="flex justify-center pt-1">
                        <button type="button" data-zoom-img="${item.q.explanationImage}" class="zoom-img-btn rounded-xl border border-sky-200 dark:border-slate-700 bg-white p-2 hover:border-sky-400 transition-colors shadow-sm">
                          <img src="${item.q.explanationImage}" alt="Ảnh lời giải chi tiết" class="mx-auto block max-h-64 max-w-full h-auto object-contain rounded-lg" />
                          <span class="block text-center text-[11px] font-semibold text-sky-700 mt-1.5">Chạm vào ảnh để phóng to</span>
                        </button>
                      </div>
                    ` : ''}
                    ${renderExplainFileCard(item.q.explanationFile)}
                  </div>
                </article>`;
              }).join('')}
            </section>
          </div>
        `;

        document.getElementById('retakeBtn').addEventListener('click', () => startExam(r.exam.id, r.mode || 'exam'));
        const copyZaloBtn = document.getElementById('copyZaloResultBtn'); if (copyZaloBtn) copyZaloBtn.addEventListener('click', () => copyVerifiedResultForZalo(r));
        const prRepBtn = document.getElementById('printResultReportBtn'); if (prRepBtn) prRepBtn.addEventListener('click', () => printResultSheet(r));
        const wordRepBtn = document.getElementById('exportWordResultBtn'); if (wordRepBtn) wordRepBtn.addEventListener('click', () => exportResultToWordDocx(r));
        const wordExamBtn = document.getElementById('exportWordExamResultBtn'); if (wordExamBtn) wordExamBtn.addEventListener('click', () => exportExamToWordDocx(r.exam));
        const prBtn = document.getElementById('printResultExamBtn'); if (prBtn) prBtn.addEventListener('click', () => printExamSheet(r.exam));
        root.querySelectorAll('.zoom-img-btn').forEach(btn => btn.addEventListener('click', () => openImageLightbox(btn.dataset.zoomImg)));
        document.getElementById('backToDashBtn').addEventListener('click', () => navigate('dashboard'));
        document.getElementById('copyScoreBtn').addEventListener('click', () => {
          copyText(`[DKSCHOOL] Kết quả ${r.exam.title}: ${r.score10.toFixed(1)}/10 điểm (${correctCount}/${r.breakdown.length} câu trọn điểm · ${formatTime(r.elapsedSec)}).`);
          showToast('Đã sao chép kết quả!', 'success');
        });
      }

      function formatFileSize(bytes) {
        const b = Number(bytes) || 0;
        if (b < 1024) return b + ' B';
        if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
        return (b / (1024 * 1024)).toFixed(2) + ' MB';
      }

      function renderExplainFileCard(fileObj) {
        if (!fileObj || !fileObj.dataUrl) return '';
        const name = esc(fileObj.name || 'file-loi-giai');
        const sizeTxt = fileObj.size ? formatFileSize(fileObj.size) : '';
        return `<div class="mt-2 flex flex-wrap items-center justify-between gap-2.5 p-2.5 rounded-xl bg-white dark:bg-slate-900/90 border border-sky-200 dark:border-slate-700 shadow-xs">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-8 h-8 rounded-lg bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13"/></svg>
            </div>
            <div class="min-w-0">
              <div class="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">${name}</div>
              <div class="text-[10px] text-slate-500 dark:text-slate-400">File lời giải đính kèm${sizeTxt ? ' · ' + sizeTxt : ''}</div>
            </div>
          </div>
          <a href="${fileObj.dataUrl}" download="${name}" class="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold shrink-0 transition-colors">Tải file xuống</a>
        </div>`;
      }

      function renderSolutionComparison(q, userAns) {
        const letters = ['A', 'B', 'C', 'D'];
        if (q.type === 'mcq') {
          const pickedHtml = userAns !== undefined ? `${letters[userAns]}. ${renderOptHtml(q.options[userAns], 'max-h-16')}` : 'Chưa chọn';
          return `<div><strong>Bạn chọn:</strong> ${pickedHtml}</div><div class="text-emerald-700 dark:text-kmint"><strong>Đáp án đúng:</strong> ${letters[q.answer]}. ${renderOptHtml(q.options[q.answer], 'max-h-16')}</div>`;
        }
        if (q.type === 'multi') {
          const picked = Array.isArray(userAns) && userAns.length ? userAns.map(i => letters[i]).join(', ') : 'Chưa chọn';
          const expected = (q.answers || []).map(i => letters[i]).join(', ');
          return `<div><strong>Bạn chọn:</strong> <span class="font-mono font-bold">${esc(picked)}</span></div><div class="text-emerald-700 dark:text-kmint"><strong>Đáp án đúng (chọn đủ):</strong> <span class="font-mono font-bold">${esc(expected)}</span></div>`;
        }
        if (q.type === 'match') {
          const ansObj = userAns || {};
          return (q.pairs || []).map((p, i) => {
            const uVal = ansObj[i] || 'Trống';
            const ok = String(uVal).toUpperCase() === String(p.answer || '').toUpperCase();
            return `<div class="${ok ? 'text-emerald-700 dark:text-kmint' : 'text-rose-600 dark:text-kcoral'}"><strong>${i + 1}.</strong> ${esc(p.left)} — Bạn ghép: <strong>${esc(uVal)}</strong> · Đáp án: <strong>${esc(p.answer)}</strong></div>`;
          }).join('');
        }
        if (q.type === 'tf') {
          const ansObj = userAns || {};
          const labels = ['a', 'b', 'c', 'd'];
          return q.statements.map((st, i) => `<div class="${ansObj[i] === st.answer ? 'text-emerald-700 dark:text-kmint' : 'text-rose-600 dark:text-kcoral'}"><strong>${labels[i]})</strong> ${renderRichMathHtml(st.text)} — Bạn chọn: <strong>${ansObj[i] === true ? 'Đúng' : ansObj[i] === false ? 'Sai' : 'Trống'}</strong> · Đáp án: <strong>${st.answer ? 'Đúng' : 'Sai'}</strong></div>`).join('');
        }
        if (q.type === 'short') {
          return `<div><strong>Bạn nhập:</strong> <span class="font-mono">${esc(userAns || 'Trống')}</span></div><div class="text-emerald-700 dark:text-kmint"><strong>Đáp án chuẩn:</strong> <span class="font-mono">${esc(q.answer)}</span></div>`;
        }
        return `<div><strong>Bài viết:</strong> ${esc(userAns ? String(userAns).slice(0, 260) : 'Chưa nhập bài')}</div>`;
      }

      // =========================================================
      // 8. VIEW 4: SỔ TAY CÂU SAI THÔNG MINH (NÂNG CẤP CHUYÊN NGHIỆP)
      // =========================================================
      function renderMistakes(root) {
        const allM = state.mistakes;
        const subjectsPresent = [...new Set(allM.map(m => m.subject).filter(Boolean))];
        if (state.mistakeFilter.subject !== 'all' && !subjectsPresent.includes(state.mistakeFilter.subject)) {
          state.mistakeFilter.subject = 'all';
        }
        const filtered = state.mistakeFilter.subject === 'all'
          ? allM
          : allM.filter(m => m.subject === state.mistakeFilter.subject);

        root.innerHTML = `
          <div class="max-w-5xl mx-auto space-y-5 animate-fade">
            <!-- Flagship Peace-Blue Header Banner -->
            <section class="hero-mesh rounded-3xl text-white p-6 sm:p-7 shadow-md flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div class="space-y-1">
                <div class="inline-flex items-center gap-2 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white/15 text-sky-50">
                  <span>Danh sách câu hỏi cần củng cố</span>
                </div>
                <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight">Ôn tập câu làm sai</h1>
                <p class="text-xs sm:text-sm text-sky-100 max-w-xl">
                  ${allM.length > 0
                    ? `Hiện có ${allM.length} câu cần ôn lại ở ${subjectsPresent.length} môn học. Khi thi lại và làm đúng, câu hỏi sẽ tự động được gỡ khỏi sổ.`
                    : 'Mỗi câu bạn trả lời chưa đúng trong phòng thi sẽ tự động lưu tại đây để ôn tập tập trung.'}
                </p>
              </div>

              ${allM.length > 0 ? `
                <div class="flex flex-wrap items-center gap-2 shrink-0">
                  <button type="button" id="quickWeakDrillBtn" class="px-4 py-2.5 rounded-xl bg-kyellow text-knavy hover:bg-amber-300 text-xs sm:text-sm font-extrabold shadow-sm transition-colors">
                    Luyện nhanh 10 phút
                  </button>
                  <button type="button" id="drillMistakesBtn" class="px-4 py-2.5 rounded-xl bg-white text-sky-900 hover:bg-sky-50 text-xs sm:text-sm font-extrabold shadow-sm transition-colors">
                    Luyện lại ${filtered.length} câu
                  </button>
                  <button type="button" id="clearMistakesBtn" class="px-3.5 py-2.5 rounded-xl bg-white/15 hover:bg-rose-500/80 text-white text-xs font-bold border border-white/25 transition-colors">
                    Xóa tất cả
                  </button>
                </div>
              ` : ''}
            </section>

            ${(() => {
              const entries = Object.entries(state.topicStats || {})
                .map(([topic, st]) => ({ topic, correct: st.correct || 0, total: st.total || 0, pct: st.total ? Math.round((st.correct / st.total) * 100) : 0 }))
                .filter(x => x.total > 0)
                .sort((a, b) => a.pct - b.pct)
                .slice(0, 6);
              if (!entries.length) return '';
              return `
                <section class="glass-panel rounded-2xl p-5 border border-sky-100 dark:border-slate-800 space-y-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <h2 class="text-xs font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">Mức độ nắm vững theo chuyên đề</h2>
                    <span class="text-[11px] text-slate-500 dark:text-slate-400">Tự động cập nhật sau mỗi bài thi</span>
                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    ${entries.map(item => {
                      const barCls = item.pct < 50 ? 'bg-rose-500' : (item.pct < 80 ? 'bg-amber-500' : 'bg-emerald-500');
                      const txtCls = item.pct < 50 ? 'text-rose-700 dark:text-rose-300' : (item.pct < 80 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300');
                      return `
                        <div class="p-3 rounded-xl bg-sky-50/50 dark:bg-slate-800/70 border border-sky-100 dark:border-slate-700 space-y-1.5">
                          <div class="flex items-center justify-between gap-2 text-xs">
                            <span class="font-bold text-slate-800 dark:text-slate-100 truncate">${esc(item.topic)}</span>
                            <span class="font-mono font-extrabold ${txtCls} shrink-0">${item.pct}%</span>
                          </div>
                          <div class="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                            <div class="h-full rounded-full ${barCls}" style="width: ${item.pct}%"></div>
                          </div>
                          <div class="text-[11px] text-slate-500 dark:text-slate-400">Đúng ${item.correct}/${item.total} câu</div>
                        </div>
                      `;
                    }).join('')}
                  </div>
                </section>
              `;
            })()}

            ${allM.length === 0 ? `
              <section class="glass-panel rounded-3xl p-10 sm:p-14 text-center border border-sky-100 dark:border-slate-800 space-y-3">
                <div class="w-12 h-12 mx-auto rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-600 dark:text-emerald-300 flex items-center justify-center text-xl font-extrabold">✓</div>
                <h2 class="text-lg font-extrabold text-slate-900 dark:text-white">Chưa có câu làm sai nào</h2>
                <p class="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">Hãy vào kho đề làm một bài kiểm tra — mọi câu làm sai sẽ được lưu gọn vào đây kèm lời giải chi tiết để bạn khắc phục triệt để.</p>
                <div class="pt-1">
                  <button type="button" id="goDashFromMistakes" class="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors">Về kho đề thi</button>
                </div>
              </section>
            ` : `
              <!-- Compact Filter & Study Mode Bar -->
              <section class="glass-panel rounded-2xl p-3.5 border border-sky-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div class="flex flex-wrap items-center gap-1.5">
                  <button type="button" data-m-subj="all" class="m-subj-btn px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${state.mistakeFilter.subject === 'all' ? 'bg-sky-600 text-white' : 'bg-sky-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-sky-100'}">Tất cả (${allM.length})</button>
                  ${subjectsPresent.map(sid => {
                    const cnt = allM.filter(x => x.subject === sid).length;
                    return `<button type="button" data-m-subj="${sid}" class="m-subj-btn px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${state.mistakeFilter.subject === sid ? 'bg-sky-600 text-white' : 'bg-sky-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-sky-100'}">${esc(subjectName(sid))} (${cnt})</button>`;
                  }).join('')}
                </div>

                <button type="button" id="toggleHideSolBtn" class="px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-colors ${state.mistakeFilter.hideSol ? 'bg-knavy text-white border-knavy' : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-sky-50'}">
                  ${state.mistakeFilter.hideSol ? 'Đang ẩn lời giải (Chế độ tự nhẩm)' : 'Ẩn lời giải để tự ôn'}
                </button>
              </section>

              <!-- Mistake Cards -->
              <div class="space-y-3.5">
                ${filtered.map((m, idx) => `
                  <article class="glass-panel rounded-2xl p-5 border border-sky-100 dark:border-slate-800 space-y-3">
                    <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                      <div class="flex flex-wrap items-center gap-2 text-xs">
                        <span class="font-mono font-extrabold px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-300">#${idx + 1}</span>
                        <span class="px-2.5 py-0.5 rounded-md bg-sky-600 text-white font-bold">${esc(subjectName(m.subject))}</span>
                        <span class="text-slate-600 dark:text-slate-300 font-medium">${esc(m.topic || 'Chuyên đề')} · Lưu ngày ${esc(m.addedAt || '')}</span>
                      </div>
                      <button type="button" data-del-mistake-id="${m.id}" class="del-mistake-btn px-3 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 text-xs font-bold transition-colors">✓ Đã khắc phục</button>
                    </div>

                    <p class="text-sm sm:text-base font-semibold text-slate-900 dark:text-white whitespace-pre-line leading-relaxed">${renderRichMathHtml(m.text)}</p>
                    ${m.image ? `
                      <div class="flex justify-center pt-1">
                        <button type="button" data-zoom-img="${m.image}" class="zoom-img-btn rounded-xl border border-sky-200 dark:border-slate-700 bg-white p-2 hover:border-sky-400">
                          <img src="${m.image}" alt="Hình câu hỏi" class="mx-auto block max-h-52 max-w-full h-auto object-contain rounded-lg" />
                        </button>
                      </div>
                    ` : ''}

                    ${!state.mistakeFilter.hideSol ? `
                      <div class="text-xs sm:text-sm text-slate-700 dark:text-slate-200 bg-sky-50/70 dark:bg-slate-800/70 border border-sky-100 dark:border-slate-700 p-3.5 rounded-xl leading-relaxed space-y-2">
                        <div><div class="flex items-center gap-1.5 mb-1"><span class="w-1.5 h-4 rounded-full bg-sky-600"></span><strong class="text-sky-800 dark:text-sky-300 text-xs uppercase tracking-wide">Lời giải chi tiết</strong></div><div class="dk-solution-body">${renderFormattedExplanation(m.explanation || ((m.explanationImage || m.explanationFile) ? 'Xem tệp/ảnh lời giải đính kèm bên dưới.' : 'Xem lại lý thuyết phần này.'), m)}</div></div>
                        ${m.explanationImage ? `
                          <div class="flex justify-center pt-1">
                            <button type="button" data-zoom-img="${m.explanationImage}" class="zoom-img-btn rounded-xl border border-sky-200 dark:border-slate-700 bg-white p-2 hover:border-sky-400 transition-colors shadow-sm">
                              <img src="${m.explanationImage}" alt="Ảnh lời giải chi tiết" class="mx-auto block max-h-60 max-w-full h-auto object-contain rounded-lg" />
                              <span class="block text-center text-[11px] font-semibold text-sky-700 mt-1.5">Chạm vào ảnh để phóng to</span>
                            </button>
                          </div>
                        ` : ''}
                        ${renderExplainFileCard(m.explanationFile)}
                      </div>
                    ` : ''}
                  </article>
                `).join('')}
              </div>
            `}
          </div>
        `;

        const goBtn = document.getElementById('goDashFromMistakes');
        if (goBtn) goBtn.addEventListener('click', () => navigate('dashboard'));
        const weakDrillBtn = document.getElementById('quickWeakDrillBtn');
        if (weakDrillBtn) weakDrillBtn.addEventListener('click', () => {
          const stats = state.topicStats || {};
          const prioritized = [...allM].sort((a, b) => {
            const sa = stats[a.topic]; const sb = stats[b.topic];
            const pa = sa && sa.total ? sa.correct / sa.total : 0.5;
            const pb = sb && sb.total ? sb.correct / sb.total : 0.5;
            return pa - pb;
          }).slice(0, 10);
          startExam({
            id: 'weak-drill-' + Date.now(),
            title: `Luyện nhanh 10 phút (${prioritized.length} câu yếu nhất)`,
            subject: prioritized[0]?.subject || 'toan',
            grade: '12',
            term: 'thpt',
            subType: 'chuyen-de',
            duration: 10,
            isMistakeDrill: true,
            questions: prioritized
          }, 'practice');
        });
        const drillBtn = document.getElementById('drillMistakesBtn');
        if (drillBtn) drillBtn.addEventListener('click', () => {
          startExam({
            id: 'mistake-drill-' + Date.now(),
            title: `Luyện tập lại ${filtered.length} câu chưa vững`,
            subject: filtered[0]?.subject || 'toan',
            grade: '12',
            term: 'thpt',
            subType: 'chuyen-de',
            duration: Math.max(10, filtered.length * 3),
            isMistakeDrill: true,
            questions: filtered
          }, 'practice');
        });
        const clearBtn = document.getElementById('clearMistakesBtn');
        if (clearBtn) clearBtn.addEventListener('click', () => {
          openConfirm('Xóa toàn bộ danh sách cần ôn lại?', 'Danh sách câu cần ôn hiện tại sẽ được làm trống.', () => {
            state.mistakes = [];
            safeSet(STORAGE_KEYS.MISTAKES, []);
            syncCloudPersonalProgress();
            updateHeaderUI();
            render();
          });
        });
        const hideSolBtn = document.getElementById('toggleHideSolBtn');
        if (hideSolBtn) hideSolBtn.addEventListener('click', () => {
          state.mistakeFilter.hideSol = !state.mistakeFilter.hideSol;
          renderMistakes(root);
        });
        root.querySelectorAll('.m-subj-btn').forEach(btn => btn.addEventListener('click', () => {
          state.mistakeFilter.subject = btn.dataset.mSubj;
          renderMistakes(root);
        }));
        root.querySelectorAll('.del-mistake-btn').forEach(btn => btn.addEventListener('click', () => {
          state.mistakes = state.mistakes.filter(m => m.id !== btn.dataset.delMistakeId);
          safeSet(STORAGE_KEYS.MISTAKES, state.mistakes);
          syncCloudPersonalProgress();
          updateHeaderUI();
          showToast('Đã đánh dấu khắc phục câu cần ôn!', 'success');
          renderMistakes(root);
        }));
        root.querySelectorAll('.zoom-img-btn').forEach(btn => btn.addEventListener('click', () => openImageLightbox(btn.dataset.zoomImg)));
      }

      // =========================================================
      // 9. VIEW 5: TEACHER EXAM STUDIO
      // =========================================================
      function openUniversalPrintPreview(fullHtmlDoc, docTitle, fileBaseName) {
        const safeName = String(fileBaseName || 'DKSCHOOL-In-A4').replace(/[^\w\-]+/g, '-').slice(0, 60);
        const oldOverlay = document.getElementById('dkPrintOverlay');
        if (oldOverlay) oldOverlay.remove();

        const overlay = document.createElement('div');
        overlay.id = 'dkPrintOverlay';
        overlay.className = 'fixed inset-0 z-[120] bg-slate-900/90 backdrop-blur-sm flex flex-col';
        overlay.innerHTML = `
          <div class="shrink-0 bg-knavy text-white px-3 sm:px-5 py-2.5 border-b border-sky-500/30 flex flex-wrap items-center justify-between gap-2" style="padding-top:max(0.625rem,env(safe-area-inset-top));">
            <div class="flex items-center gap-2 min-w-0">
              <span class="px-2 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/40 text-sky-300 text-[11px] font-extrabold shrink-0">Xem trước A4</span>
              <span class="text-xs sm:text-sm font-bold truncate">${esc(docTitle || 'In tài liệu DKSCHOOL')}</span>
            </div>
            <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button type="button" id="dkPrintNowBtn" class="px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs sm:text-sm shadow-sm transition-colors cursor-pointer">In / Lưu PDF</button>
              <button type="button" id="dkPrintDownloadBtn" class="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-xs transition-colors cursor-pointer">Tải bản in</button>
              <button type="button" id="dkPrintCloseBtn" class="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-100 font-bold text-xs transition-colors cursor-pointer">✕ Đóng</button>
            </div>
          </div>
          <div class="flex-1 min-h-0 bg-slate-200 dark:bg-slate-950 relative">
            <iframe id="dkPrintPreviewFrame" title="Xem trước bản in" class="w-full h-full border-0 bg-white"></iframe>
          </div>
        `;
        document.body.appendChild(overlay);

        const iframe = overlay.querySelector('#dkPrintPreviewFrame');
        iframe.srcdoc = fullHtmlDoc;

        let activePrintCleanup = null;
        const closeOverlay = () => {
          if (typeof activePrintCleanup === 'function') activePrintCleanup();
          overlay.remove();
          document.removeEventListener('keydown', onEsc);
        };
        const onEsc = (e) => { if (e.key === 'Escape') closeOverlay(); };
        document.addEventListener('keydown', onEsc);
        overlay.querySelector('#dkPrintCloseBtn').addEventListener('click', closeOverlay);

        const triggerNativePrint = () => {
          try {
            const idoc = iframe.contentDocument;
            const iwin = iframe.contentWindow;
            if (!idoc || !idoc.body) {
              window.print();
              return;
            }
            // Ensure KaTeX is rendered inside iframe or fallback before printing
            const hasMathTokens = /\$[^$]+\$/.test(idoc.body.textContent || '');
            if (hasMathTokens && !idoc.body.querySelector('.katex') && typeof iwin.renderMathInElement === 'function') {
              try {
                iwin.renderMathInElement(idoc.body, {
                  delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false }],
                  ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
                  throwOnError: false
                });
              } catch {}
            }
            const isMobileOrStandalone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
            if (!isMobileOrStandalone && iwin && typeof iwin.print === 'function') {
              const prevTitle = document.title;
              document.title = docTitle || prevTitle;
              iwin.focus();
              iwin.print();
              setTimeout(() => { document.title = prevTitle; }, 1500);
              return;
            }
            if (typeof activePrintCleanup === 'function') activePrintCleanup();
            let mount = document.getElementById('dkNativePrintMount');
            if (!mount) {
              mount = document.createElement('div');
              mount.id = 'dkNativePrintMount';
              document.body.appendChild(mount);
            }
            const styleTexts = Array.from(idoc.querySelectorAll('style')).map(s => {
              return String(s.textContent || '')
                .replace(/body\.show-solutions/g, '#dkNativePrintMount.show-solutions')
                .replace(/body\.show-sol-detail/g, '#dkNativePrintMount.show-sol-detail')
                .replace(/body\.show-exam-first/g, '#dkNativePrintMount.show-exam-first')
                .replace(/(^|[},\s])body(?=[\s.{,:])/gm, '$1#dkNativePrintMount');
            }).join('\n');

            const bodyClone = idoc.body.cloneNode(true);
            bodyClone.querySelectorAll('script, .toolbar, .no-print').forEach(el => el.remove());

            mount.className = idoc.body.className || '';
            mount.innerHTML = `<style>${styleTexts}</style>` + bodyClone.innerHTML;

            if (hasMathTokens && typeof window.renderMathInElement === 'function' && !mount.querySelector('.katex')) {
              try {
                window.renderMathInElement(mount, {
                  delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false }],
                  ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
                  throwOnError: false
                });
              } catch {}
            }

            const prevTitle = document.title;
            document.title = docTitle || prevTitle;
            document.body.classList.remove('exam-anti-capture');
            document.body.classList.add('dk-printing-sheet');

            let cleaned = false;
            let fallbackTimer = null;
            const cleanup = () => {
              if (cleaned) return;
              cleaned = true;
              if (fallbackTimer) clearTimeout(fallbackTimer);
              document.body.classList.remove('dk-printing-sheet');
              document.title = prevTitle;
              mount.innerHTML = '';
              window.removeEventListener('afterprint', cleanup);
              activePrintCleanup = null;
            };
            activePrintCleanup = cleanup;
            window.addEventListener('afterprint', cleanup);
            fallbackTimer = setTimeout(cleanup, 180000);
            window.print();
          } catch (err) {
            showToast('Trình duyệt hiện tại không hỗ trợ in trực tiếp. Hãy nhấn "Tải bản in" rồi mở bằng Chrome/Safari để in.', 'warn');
          }
        };

        overlay.querySelector('#dkPrintNowBtn').addEventListener('click', triggerNativePrint);

        // Also wire any "In" button inside the iframe toolbar to call triggerNativePrint directly
        iframe.addEventListener('load', () => {
          try {
            const idoc = iframe.contentDocument;
            if (!idoc) return;
            idoc.querySelectorAll('button').forEach(b => {
              const oc = b.getAttribute('onclick') || '';
              if (oc.includes('window.print')) {
                b.removeAttribute('onclick');
                b.addEventListener('click', (ev) => {
                  ev.preventDefault();
                  triggerNativePrint();
                });
              }
            });
          } catch {}
        });

        overlay.querySelector('#dkPrintDownloadBtn').addEventListener('click', () => {
          try {
            let finalHtml = fullHtmlDoc;
            const idoc = iframe.contentDocument;
            if (idoc && idoc.documentElement) {
              finalHtml = '<!DOCTYPE html>\n' + idoc.documentElement.outerHTML;
            }
            const blob = new Blob([finalHtml], { type: 'text/html;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = safeName + '.html';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
            showToast('Đã tải file bản in (.html). Mở bằng Chrome hoặc Safari trên điện thoại rồi chọn In / Lưu PDF!', 'success');
          } catch {
            showToast('Không thể tải file in lúc này.', 'error');
          }
        });
      }

      
      // =========================================================================
      // DKSCHOOL v32: Structured Pedagogical Solution Formatter
      // =========================================================================
      function renderFormattedExplanation(rawText, q) {
        const txt = String(rawText || '').trim();
        if (!txt) return '<p class="text-slate-500 italic text-xs">Chưa có lời giải chi tiết.</p>';

        // Protect LaTeX math segments so inline markdown formatting never breaks formulas
        const renderInline = (lineStr) => {
          const tokens = [];
          const masked = String(lineStr).replace(/(\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])+\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/g, (m) => {
            const idx = tokens.length;
            tokens.push(_dkNormalizeLatexStars(m));
            return `@@DKMATH_${idx}@@`;
          });
          let html = esc(masked);
          html = html.replace(/\*\*((?:(?!\*\*)[\s\S])+?)\*\*/g, '<strong class="font-bold text-slate-900 dark:text-white">$1</strong>');
          html = html.replace(/(^|[\s(\[“"'])(?:\*)([^\s*][^\n*]*?[^\s*]|[^\s*])(?:\*)(?=$|[\s.,;:!?\)\]”"'])/g, '$1<em>$2</em>');
          html = html.replace(/`([^`]+)`/g, '<code class="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[12px] font-mono text-sky-800 dark:text-sky-300">$1</code>');
          html = html.replace(/@@DKMATH_(\d+)@@/g, (_, idx) => tokens[Number(idx)] || '');
          return html;
        };

        // Normalize & split cramped single-line solutions into clean logical steps
        let normalized = txt.replace(/\r\n/g, '\n');
        // Split inline "a) Đúng ... b) Sai ..." if written on one line
        normalized = normalized.replace(/([.;])\s+(?=[a-d]\)\s*(?:\*\*)?(?:Đúng|Sai))/gi, '$1\n');
        // Split before "Chọn đáp án" or "Vậy " if attached at end of a long paragraph
        normalized = normalized.replace(/([.])\s+(?=Chọn đáp án\b|Kết luận:|Đáp án đúng:)/g, '$1\n');

        const rawLines = normalized.split('\n').map(l => l.trim()).filter(Boolean);
        const blocks = [];

        rawLines.forEach((line) => {
          // 1. True/False statement line: "- a) Đúng: ..." or "**a) Sai**: ..." or "a) Đúng: ..."
          const tfMatch = line.match(/^(?:[-•*+]\s*)?(?:\*\*)?([a-d])\)\s*(?:\*\*)?(Đúng|Sai)(?:\*\*)?\s*[:.\-–—]?\s*(?:\*\*)?\s*(.*)$/i);
          if (tfMatch) {
            const lbl = tfMatch[1].toLowerCase();
            const isTrue = tfMatch[2].toLowerCase() === 'đúng';
            const rest = tfMatch[3] || '';
            blocks.push(`
              <div class="flex items-start gap-2.5 py-1.5 px-2.5 rounded-xl ${isTrue ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/60' : 'bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-900/60'}">
                <span class="shrink-0 mt-0.5 px-2 py-0.5 rounded-md text-[11px] font-extrabold ${isTrue ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}">${lbl}) ${isTrue ? 'Đúng' : 'Sai'}</span>
                <div class="text-[13px] leading-relaxed text-slate-700 dark:text-slate-200 flex-1">${renderInline(rest || (isTrue ? 'Phát biểu đúng.' : 'Phát biểu sai.'))}</div>
              </div>
            `);
            return;
          }

          // 2. Conclusion / Final answer line
          if (/^(?:[-•*]\s*)?(?:\*\*)?(?:Chọn đáp án|Đáp án đúng|Kết luận|Vậy\s+(?:giá trị|tổng|số|thời gian|chi phí|diện tích|công ty|doanh nghiệp|cơ quan|đáp án|xác suất|ta có|m\s*=|t\s*=))/i.test(line)) {
            const cleanLine = line.replace(/^[-•*]\s*/, '');
            blocks.push(`
              <div class="mt-2 px-3 py-2 rounded-xl bg-sky-50/90 dark:bg-sky-950/45 border-l-4 border-sky-600 text-[13px] font-semibold leading-relaxed text-sky-950 dark:text-sky-100">
                ${renderInline(cleanLine)}
              </div>
            `);
            return;
          }

          // 3. Explicit Step header ("Bước 1: ...")
          const stepMatch = line.match(/^(?:[-•*+]\s*)?(?:\*\*)?(Bước\s+\d+)(?:\*\*)?\s*[:.\-–—]\s*(?:\*\*)?\s*(.*)$/i);
          if (stepMatch) {
            blocks.push(`
              <div class="flex items-start gap-2 pt-1">
                <span class="shrink-0 mt-0.5 px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-900/70 text-sky-800 dark:text-sky-200 text-[11px] font-extrabold">${esc(stepMatch[1])}</span>
                <div class="text-[13px] leading-relaxed text-slate-700 dark:text-slate-200 flex-1">${renderInline(stepMatch[2])}</div>
              </div>
            `);
            return;
          }

          // 4. Bullet line ("- ..." or "+ ...")
          const bulMatch = line.match(/^[-•+]\s+(.*)$/);
          if (bulMatch) {
            blocks.push(`
              <div class="flex items-start gap-2 pl-1 text-[13px] leading-relaxed text-slate-700 dark:text-slate-200">
                <span class="shrink-0 mt-1.5 w-1.5 h-1.5 rounded-full bg-sky-500"></span>
                <div class="flex-1">${renderInline(bulMatch[1])}</div>
              </div>
            `);
            return;
          }

          // 5. Standard reasoning paragraph
          blocks.push(`<p class="text-[13px] leading-relaxed text-slate-700 dark:text-slate-200">${renderInline(line)}</p>`);
        });

        return `<div class="space-y-1.5 mt-1.5">${blocks.join('')}</div>`;
      }

      // =========================================================================
      // DKSCHOOL v32: Pure-JS LaTeX -> Microsoft Word OMML (<m:oMath>) + .docx Builder
      // =========================================================================
      const _DK_XML_ESC = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

      const _DK_TEX_SYMBOLS = {
        '\\alpha': 'α', '\\beta': 'β', '\\gamma': 'γ', '\\delta': 'δ', '\\Delta': 'Δ',
        '\\epsilon': 'ε', '\\varepsilon': 'ε', '\\theta': 'θ', '\\lambda': 'λ', '\\mu': 'μ',
        '\\pi': 'π', '\\rho': 'ρ', '\\sigma': 'σ', '\\varphi': 'φ', '\\phi': 'ϕ', '\\omega': 'ω', '\\Omega': 'Ω',
        '\\infty': '∞', '\\le': '≤', '\\leq': '≤', '\\ge': '≥', '\\geq': '≥', '\\ne': '≠', '\\neq': '≠',
        '\\approx': '≈', '\\equiv': '≡', '\\pm': '±', '\\mp': '∓', '\\cdot': '·', '\\times': '×', '\\div': '÷',
        '\\circ': '°', '\\in': '∈', '\\notin': '∉', '\\cup': '∪', '\\cap': '∩', '\\setminus': '∖',
        '\\subset': '⊂', '\\subseteq': '⊆', '\\emptyset': '∅', '\\forall': '∀', '\\exists': '∃',
        '\\perp': '⊥', '\\parallel': '∥', '\\angle': '∠', '\\triangle': '△',
        '\\Leftrightarrow': '⇔', '\\Rightarrow': '⇒', '\\Leftarrow': '⇐', '\\to': '→', '\\rightarrow': '→', '\\leftarrow': '←',
        '\\dots': '…', '\\ldots': '…', '\\cdots': '⋯', '\\,': ' ', '\\;': ' ', '\\:': ' ', '\\!': '', '\\ ': ' ',
        '\\quad': '  ', '\\qquad': '    ', '\\{': '{', '\\}': '}', '\\%': '%', '\\&': '&', '\\_': '_',
        '\\sin': 'sin', '\\cos': 'cos', '\\tan': 'tan', '\\cot': 'cot', '\\arctan': 'arctan', '\\arcsin': 'arcsin', '\\arccos': 'arccos',
        '\\log': 'log', '\\ln': 'ln', '\\lg': 'lg', '\\max': 'max', '\\min': 'min', '\\lim': 'lim', '\\exp': 'exp',
        '\\implies': '⇒', '\\iff': '⇔', '\\ast': '·', '\\star': '★', '\\bullet': '•', '\\propto': '∝',
        '\\sim': '∼', '\\simeq': '≃', '\\cong': '≅', '\\supset': '⊃', '\\supseteq': '⊇', '\\subsetneq': '⊊',
        '\\vee': '∨', '\\wedge': '∧', '\\neg': '¬', '\\mid': '|', '\\vert': '|', '\\Vert': '‖', '\\prime': '′'
      };

      function _dkOmmlRun(text, isNormal) {
        if (!text) return '';
        const rPr = isNormal ? '<m:rPr><m:nor/></m:rPr>' : '';
        return `<m:r>${rPr}<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:sz w:val="24"/></w:rPr><m:t xml:space="preserve">${_DK_XML_ESC(text)}</m:t></m:r>`;
      }

      function _dkReadGroup(str, pos) {
        while (pos < str.length && str[pos] === ' ') pos++;
        if (pos >= str.length) return { content: '', next: pos };
        if (str[pos] === '{') {
          let depth = 0, i = pos;
          for (; i < str.length; i++) {
            if (str[i] === '\\' && i + 1 < str.length) { i++; continue; }
            if (str[i] === '{') depth++;
            else if (str[i] === '}') {
              depth--;
              if (depth === 0) return { content: str.slice(pos + 1, i), next: i + 1 };
            }
          }
          return { content: str.slice(pos + 1), next: str.length };
        }
        if (str[pos] === '\\') {
          const m = str.slice(pos).match(/^\\([a-zA-Z]+|.)/);
          if (m) return { content: m[0], next: pos + m[0].length };
        }
        return { content: str[pos], next: pos + 1 };
      }

      function _dkLatexToOmmlInner(tex) {
        let s = String(tex || '').trim();
        // Clean display sizing commands that don't affect structure
        s = s.replace(/\\(?:displaystyle|textstyle|scriptstyle|Big|big|bigg|Bigg)\b/g, '');
        const nodes = [];
        let i = 0;

        const parseOne = () => {
          while (i < s.length && (s[i] === ' ' || s[i] === '\t' || s[i] === '\n')) i++;
          if (i >= s.length) return null;

          // Braced group
          if (s[i] === '{') {
            const g = _dkReadGroup(s, i);
            i = g.next;
            return _dkLatexToOmmlInner(g.content);
          }

          // Command
          if (s[i] === '\\') {
            const m = s.slice(i).match(/^\\([a-zA-Z]+|.)/);
            const cmd = m ? m[0] : '\\';
            i += cmd.length;

            if (cmd === '\\frac' || cmd === '\\dfrac' || cmd === '\\tfrac') {
              const g1 = _dkReadGroup(s, i); i = g1.next;
              const g2 = _dkReadGroup(s, i); i = g2.next;
              return `<m:f><m:num>${_dkLatexToOmmlInner(g1.content)}</m:num><m:den>${_dkLatexToOmmlInner(g2.content)}</m:den></m:f>`;
            }
            if (cmd === '\\sqrt') {
              let degXml = '<m:deg/>';
              let degHide = '<m:degHide m:val="1"/>';
              while (i < s.length && s[i] === ' ') i++;
              if (s[i] === '[') {
                const closeB = s.indexOf(']', i);
                if (closeB !== -1) {
                  degXml = `<m:deg>${_dkLatexToOmmlInner(s.slice(i + 1, closeB))}</m:deg>`;
                  degHide = '';
                  i = closeB + 1;
                }
              }
              const g = _dkReadGroup(s, i); i = g.next;
              return `<m:rad><m:radPr>${degHide}</m:radPr>${degXml}<m:e>${_dkLatexToOmmlInner(g.content)}</m:e></m:rad>`;
            }
            if (cmd === '\\vec' || cmd === '\\overrightarrow') {
              const g = _dkReadGroup(s, i); i = g.next;
              return `<m:acc><m:accPr><m:chr m:val="⃗"/></m:accPr><m:e>${_dkLatexToOmmlInner(g.content)}</m:e></m:acc>`;
            }
            if (cmd === '\\hat' || cmd === '\\widehat') {
              const g = _dkReadGroup(s, i); i = g.next;
              return `<m:acc><m:accPr><m:chr m:val="̂"/></m:accPr><m:e>${_dkLatexToOmmlInner(g.content)}</m:e></m:acc>`;
            }
            if (cmd === '\\tilde' || cmd === '\\widetilde') {
              const g = _dkReadGroup(s, i); i = g.next;
              return `<m:acc><m:accPr><m:chr m:val="̃"/></m:accPr><m:e>${_dkLatexToOmmlInner(g.content)}</m:e></m:acc>`;
            }
            if (cmd === '\\begin') {
              const envG = _dkReadGroup(s, i); i = envG.next;
              const envName = envG.content.trim();
              const endTag = `\\end{${envName}}`;
              const endPos = s.indexOf(endTag, i);
              const body = endPos !== -1 ? s.slice(i, endPos) : s.slice(i);
              i = endPos !== -1 ? endPos + endTag.length : s.length;
              const rows = body.split('\\\\').map(r => r.trim()).filter(Boolean);
              const mRows = rows.map(r => {
                const cols = r.split('&').map(c => `<m:e>${_dkLatexToOmmlInner(c.trim())}</m:e>`).join('');
                return `<m:mr>${cols}</m:mr>`;
              }).join('');
              const matXml = `<m:m>${mRows}</m:m>`;
              if (envName === 'cases') {
                return `<m:d><m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/></m:dPr><m:e>${matXml}</m:e></m:d>`;
              }
              return matXml;
            }
            if (cmd === '\\bar' || cmd === '\\overline') {
              const g = _dkReadGroup(s, i); i = g.next;
              return `<m:bar><m:barPr><m:pos m:val="top"/></m:barPr><m:e>${_dkLatexToOmmlInner(g.content)}</m:e></m:bar>`;
            }
            if (cmd === '\\text' || cmd === '\\mathrm' || cmd === '\\textbf' || cmd === '\\operatorname') {
              const g = _dkReadGroup(s, i); i = g.next;
              return _dkOmmlRun(g.content, true);
            }
            if (cmd === '\\mathbb') {
              const g = _dkReadGroup(s, i); i = g.next;
              const bbMap = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ' };
              return _dkOmmlRun(bbMap[g.content.trim()] || g.content, true);
            }
            if (cmd === '\\left') {
              while (i < s.length && s[i] === ' ') i++;
              let begChr = '(';
              if (s.startsWith('\\{', i)) { begChr = '{'; i += 2; }
              else if (s.startsWith('\\|', i)) { begChr = '‖'; i += 2; }
              else if (s[i] === '.') { begChr = ''; i++; }
              else if (i < s.length) { begChr = s[i]; i++; }

              // Find matching \right
              let depth = 1, j = i, endChr = ')';
              while (j < s.length && depth > 0) {
                if (s.startsWith('\\left', j)) { depth++; j += 5; }
                else if (s.startsWith('\\right', j)) {
                  depth--;
                  if (depth === 0) break;
                  j += 6;
                } else j++;
              }
              const inner = s.slice(i, j);
              i = j;
              if (s.startsWith('\\right', i)) {
                i += 6;
                while (i < s.length && s[i] === ' ') i++;
                if (s.startsWith('\\}', i)) { endChr = '}'; i += 2; }
                else if (s.startsWith('\\|', i)) { endChr = '‖'; i += 2; }
                else if (s[i] === '.') { endChr = ''; i++; }
                else if (i < s.length) { endChr = s[i]; i++; }
              }
              return `<m:d><m:dPr><m:begChr m:val="${_DK_XML_ESC(begChr)}"/><m:endChr m:val="${_DK_XML_ESC(endChr)}"/></m:dPr><m:e>${_dkLatexToOmmlInner(inner)}</m:e></m:d>`;
            }
            if (cmd === '\\int' || cmd === '\\sum' || cmd === '\\prod') {
              const sym = cmd === '\\int' ? '∫' : (cmd === '\\sum' ? '∑' : '∏');
              let sub = '', sup = '';
              for (let k = 0; k < 2; k++) {
                while (i < s.length && s[i] === ' ') i++;
                if (s[i] === '_') { i++; const g = _dkReadGroup(s, i); i = g.next; sub = _dkLatexToOmmlInner(g.content); }
                else if (s[i] === '^') { i++; const g = _dkReadGroup(s, i); i = g.next; sup = _dkLatexToOmmlInner(g.content); }
              }
              const subHide = sub ? '' : '<m:subHide m:val="1"/>';
              const supHide = sup ? '' : '<m:supHide m:val="1"/>';
              return `<m:nary><m:naryPr><m:chr m:val="${sym}"/>${subHide}${supHide}</m:naryPr><m:sub>${sub}</m:sub><m:sup>${sup}</m:sup><m:e>${_dkOmmlRun(' ', true)}</m:e></m:nary>`;
            }
            if (_DK_TEX_SYMBOLS[cmd] !== undefined) {
              const isFn = /^\\(?:sin|cos|tan|cot|arctan|arcsin|arccos|log|ln|lg|max|min|lim|exp)$/.test(cmd);
              return _dkOmmlRun(_DK_TEX_SYMBOLS[cmd], isFn);
            }
            return _dkOmmlRun(cmd.slice(1), true);
          }

          // Plain characters
          const ch = s[i++];
          if (ch === '*') {
            const prevCh = s.slice(Math.max(0, i - 3), i - 1);
            const isSupStar = prevCh.endsWith('^') || prevCh.endsWith('^{');
            return _dkOmmlRun(isSupStar ? '*' : '·', true);
          }
          return _dkOmmlRun(ch, /[0-9.,;:()\[\]=+\-*/|<>!?]/.test(ch));
        };

        while (i < s.length) {
          const base = parseOne();
          if (base === null) break;
          let sub = null, sup = null;
          for (let k = 0; k < 2; k++) {
            while (i < s.length && s[i] === ' ') i++;
            if (s[i] === '_') {
              i++;
              const g = _dkReadGroup(s, i); i = g.next;
              sub = _dkLatexToOmmlInner(g.content);
            } else if (s[i] === '^') {
              i++;
              const g = _dkReadGroup(s, i); i = g.next;
              sup = _dkLatexToOmmlInner(g.content);
            }
          }
          if (sub !== null && sup !== null) {
            nodes.push(`<m:sSubSup><m:e>${base}</m:e><m:sub>${sub}</m:sub><m:sup>${sup}</m:sup></m:sSubSup>`);
          } else if (sup !== null) {
            nodes.push(`<m:sSup><m:e>${base}</m:e><m:sup>${sup}</m:sup></m:sSup>`);
          } else if (sub !== null) {
            nodes.push(`<m:sSub><m:e>${base}</m:e><m:sub>${sub}</m:sub></m:sSub>`);
          } else {
            nodes.push(base);
          }
        }
        return nodes.join('');
      }

      function _dkLatexToOmml(tex) {
        return `<m:oMath>${_dkLatexToOmmlInner(tex)}</m:oMath>`;
      }

      function _dkTextToWordRuns(text, opts) {
        const o = opts || {};
        const colorXml = o.color ? `<w:color w:val="${o.color}"/>` : '';
        const szXml = `<w:sz w:val="${o.sz || 24}"/><w:szCs w:val="${o.sz || 24}"/>`;
        const makeRun = (t, bold, italic) => {
          if (!t) return '';
          return `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>${bold ? '<w:b/>' : ''}${italic ? '<w:i/>' : ''}${colorXml}${szXml}</w:rPr><w:t xml:space="preserve">${_DK_XML_ESC(t)}</w:t></w:r>`;
        };
        const emitMathOrText = (seg, bold, italic) => {
          const parts = [];
          const mathRe = /(\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])+\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/g;
          let last = 0, m;
          while ((m = mathRe.exec(seg)) !== null) {
            if (m.index > last) parts.push(makeRun(seg.slice(last, m.index), bold, italic));
            const tok = m[0];
            if (tok.startsWith('$$') && tok.endsWith('$$')) parts.push(_dkLatexToOmml(tok.slice(2, -2)));
            else if (tok.startsWith('$') && tok.endsWith('$')) parts.push(_dkLatexToOmml(tok.slice(1, -1)));
            else if ((tok.startsWith('\\[') && tok.endsWith('\\]')) || (tok.startsWith('\\(') && tok.endsWith('\\)'))) parts.push(_dkLatexToOmml(tok.slice(2, -2)));
            last = mathRe.lastIndex;
          }
          if (last < seg.length) parts.push(makeRun(seg.slice(last), bold, italic));
          return parts.join('');
        };

        // Mask math first so **bold** and *italic* can wrap math cleanly without breaking it
        const str = String(text || '');
        const mathTokens = [];
        const masked = str.replace(/(\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])+\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/g, (m) => {
          const idx = mathTokens.length;
          mathTokens.push(m);
          return `@@DKWM_${idx}@@`;
        });
        const unmask = (s) => s.replace(/@@DKWM_(\d+)@@/g, (_, idx) => mathTokens[Number(idx)] || '');

        const out = [];
        const mdRe = /(\*\*(?:(?!\*\*)[\s\S])+?\*\*|(?<=^|[\s(\[“"'])\*[^\s*][^\n*]*?\*(?=$|[\s.,;:!?\)\]”"']))/g;
        let last = 0, mm;
        while ((mm = mdRe.exec(masked)) !== null) {
          if (mm.index > last) out.push(emitMathOrText(unmask(masked.slice(last, mm.index)), !!o.bold, !!o.italic));
          const tok = mm[0];
          if (tok.startsWith('**') && tok.endsWith('**')) {
            out.push(emitMathOrText(unmask(tok.slice(2, -2)), true, !!o.italic));
          } else if (tok.startsWith('*') && tok.endsWith('*')) {
            out.push(emitMathOrText(unmask(tok.slice(1, -1)), !!o.bold, true));
          }
          last = mdRe.lastIndex;
        }
        if (last < masked.length) out.push(emitMathOrText(unmask(masked.slice(last)), !!o.bold, !!o.italic));
        return out.join('');
      }

      function _dkWordPara(runsXml, pOpts) {
        const o = pOpts || {};
        const jc = o.align ? `<w:jc w:val="${o.align}"/>` : '';
        const sp = `<w:spacing w:before="${o.before ?? 40}" w:after="${o.after ?? 75}" w:line="${o.line ?? 276}" w:lineRule="auto"/>`;
        const ind = (o.left || o.right) ? `<w:ind${o.left ? ` w:left="${o.left}"` : ''}${o.right ? ` w:right="${o.right}"` : ''}/>` : '';
        const shd = o.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.fill}"/>` : '';
        const kn = o.keepNext ? '<w:keepNext/>' : '';
        const kl = o.keepLines ? '<w:keepLines/>' : '';
        const bdrParts = [];
        if (o.leftBorder) bdrParts.push(`<w:left w:val="single" w:sz="18" w:space="8" w:color="${o.leftBorder}"/>`);
        if (o.bottomBorder) bdrParts.push(`<w:bottom w:val="single" w:sz="6" w:space="4" w:color="${o.bottomBorder}"/>`);
        const bdr = bdrParts.length ? `<w:pBdr>${bdrParts.join('')}</w:pBdr>` : '';
        return `<w:p><w:pPr>${kn}${kl}${jc}${sp}${ind}${shd}${bdr}</w:pPr>${runsXml}</w:p>`;
      }

      // Minimal pure-JS Store ZIP writer (CRC32 + standard PKZIP headers) for .docx
      function _dkBuildZipBytes(files) {
        const crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
          let c = n;
          for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
          crcTable[n] = c >>> 0;
        }
        const crc32 = (buf) => {
          let c = 0xFFFFFFFF;
          for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
          return (c ^ 0xFFFFFFFF) >>> 0;
        };
        const enc = new TextEncoder();
        const locals = [];
        const centrals = [];
        let offset = 0;

        files.forEach(({ name, data }) => {
          const nameBytes = enc.encode(name);
          const dataBytes = (data instanceof Uint8Array) ? data : enc.encode(String(data));
          const crc = crc32(dataBytes);
          const sz = dataBytes.length;

          const lh = new Uint8Array(30 + nameBytes.length);
          const lv = new DataView(lh.buffer);
          lv.setUint32(0, 0x04034b50, true);
          lv.setUint16(4, 20, true);
          lv.setUint16(6, 0x0800, true);
          lv.setUint16(8, 0, true);
          lv.setUint32(14, crc, true);
          lv.setUint32(18, sz, true);
          lv.setUint32(22, sz, true);
          lv.setUint16(26, nameBytes.length, true);
          lh.set(nameBytes, 30);
          locals.push(lh, dataBytes);

          const ch = new Uint8Array(46 + nameBytes.length);
          const cv = new DataView(ch.buffer);
          cv.setUint32(0, 0x02014b50, true);
          cv.setUint16(4, 20, true);
          cv.setUint16(6, 20, true);
          cv.setUint16(8, 0x0800, true);
          cv.setUint16(10, 0, true);
          cv.setUint32(16, crc, true);
          cv.setUint32(20, sz, true);
          cv.setUint32(24, sz, true);
          cv.setUint16(28, nameBytes.length, true);
          cv.setUint32(42, offset, true);
          ch.set(nameBytes, 46);
          centrals.push(ch);

          offset += lh.length + sz;
        });

        const cdSize = centrals.reduce((a, b) => a + b.length, 0);
        const eocd = new Uint8Array(22);
        const ev = new DataView(eocd.buffer);
        ev.setUint32(0, 0x06054b50, true);
        ev.setUint16(8, files.length, true);
        ev.setUint16(10, files.length, true);
        ev.setUint32(12, cdSize, true);
        ev.setUint32(16, offset, true);

        const total = offset + cdSize + eocd.length;
        const out = new Uint8Array(total);
        let p = 0;
        locals.forEach(b => { out.set(b, p); p += b.length; });
        centrals.forEach(b => { out.set(b, p); p += b.length; });
        out.set(eocd, p);
        return out;
      }

      async function _dkDataUrlToPngBytes(dataUrl) {
        if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null;
        try {
          if (typeof document === 'undefined') return null;
          return await new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
              try {
                const maxW = 540;
                const scale = img.naturalWidth > maxW ? (maxW / img.naturalWidth) : 1;
                const w = Math.max(1, Math.round(img.naturalWidth * scale));
                const h = Math.max(1, Math.round(img.naturalHeight * scale));
                const cv = document.createElement('canvas');
                cv.width = w; cv.height = h;
                const ctx = cv.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, w, h);
                ctx.drawImage(img, 0, 0, w, h);
                const pngUrl = cv.toDataURL('image/png');
                const b64 = pngUrl.split(',')[1];
                const bin = atob(b64);
                const bytes = new Uint8Array(bin.length);
                for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
                resolve({ bytes, width: w, height: h });
              } catch { resolve(null); }
            };
            img.onerror = () => resolve(null);
            img.src = dataUrl;
          });
        } catch { return null; }
      }

      function _dkWordImagePara(rId, wPx, hPx, imgId) {
        const maxIn = 4.6;
        const dpi = 96;
        let wIn = wPx / dpi, hIn = hPx / dpi;
        if (wIn > maxIn) { hIn = hIn * (maxIn / wIn); wIn = maxIn; }
        const cx = Math.round(wIn * 914400);
        const cy = Math.round(hIn * 914400);
        return `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="60" w:after="100"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${imgId}" name="Picture ${imgId}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${imgId}" name="img${imgId}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
      }

      // === DKSCHOOL Unified Word (.docx) Design System (Synchronized across PhieuKetQua & DeThi) ===
      const _DK_WORD_THEME = {
        contentW: 9746,
        primary: '0284C7',
        primaryDark: '0369A1',
        navy: '0B1B3F',
        ink: '0F172A',
        body: '1E293B',
        muted: '475569',
        subtle: '64748B',
        softBg: 'F8FAFC',
        skySoft: 'F0F9FF',
        skyTint: 'E0F2FE',
        skyBorder: '7DD3FC',
        skyBorderSoft: 'BAE6FD',
        gridBorder: 'CBD5E1',
        ok: '047857',
        okText: '166534',
        okBg: 'DCFCE7',
        warn: '92400E',
        warnBg: 'FEF3C7',
        err: '991B1B',
        errBg: 'FEE2E2'
      };

      function _dkWordMakeCell(innerXml, opts = {}) {
        const w = opts.w || 2400;
        const fill = opts.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${opts.fill}"/>` : '';
        const vAlign = `<w:vAlign w:val="${opts.vAlign || 'center'}"/>`;
        const span = opts.gridSpan > 1 ? `<w:gridSpan w:val="${opts.gridSpan}"/>` : '';
        const mar = `<w:tcMar><w:top w:w="${opts.pt ?? 75}" w:type="dxa"/><w:bottom w:w="${opts.pb ?? 75}" w:type="dxa"/><w:left w:w="${opts.pl ?? 110}" w:type="dxa"/><w:right w:w="${opts.pr ?? 110}" w:type="dxa"/></w:tcMar>`;
        let borders = '';
        if (opts.borderColor) {
          const bsz = opts.borderSz || 6;
          const bc = opts.borderColor;
          borders = `<w:tcBorders><w:top w:val="single" w:sz="${bsz}" w:space="0" w:color="${bc}"/><w:left w:val="single" w:sz="${bsz}" w:space="0" w:color="${bc}"/><w:bottom w:val="single" w:sz="${bsz}" w:space="0" w:color="${bc}"/><w:right w:val="single" w:sz="${bsz}" w:space="0" w:color="${bc}"/></w:tcBorders>`;
        } else if (opts.noBorder) {
          borders = `<w:tcBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/></w:tcBorders>`;
        }
        return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${span}${borders}${fill}${mar}${vAlign}</w:tcPr>${innerXml}</w:tc>`;
      }

      function _dkWordSectionBanner(titleText) {
        const T = _DK_WORD_THEME;
        const p = _dkWordPara(_dkTextToWordRuns(titleText, { bold: true, sz: 21, color: 'FFFFFF' }), { before: 20, after: 20, keepNext: true });
        return `<w:tbl><w:tblPr><w:tblW w:w="${T.contentW}" w:type="dxa"/><w:tblBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr><w:tr><w:trPr><w:cantSplit/></w:trPr>${_dkWordMakeCell(p, { w: T.contentW, fill: T.primary, pt: 68, pb: 68, pl: 150, pr: 150, noBorder: true })}</w:tr></w:tbl>`;
      }

      function _dkWordPartHeader(partTitle) {
        const T = _DK_WORD_THEME;
        return _dkWordPara(
          _dkTextToWordRuns(partTitle, { bold: true, sz: 23, color: T.primaryDark }),
          { before: 140, after: 65, fill: T.skySoft, leftBorder: T.primary, left: 120, keepNext: true }
        );
      }

      function _dkWordMasthead({ leftSub, leftTagline, docTitle, examTitle, metaLine }) {
        const T = _DK_WORD_THEME;
        const mastLeft =
          _dkWordPara(_dkTextToWordRuns('HỆ THỐNG LUYỆN THI DKSCHOOL', { bold: true, sz: 22, color: T.ink }), { align: 'center', before: 0, after: 20 }) +
          _dkWordPara(_dkTextToWordRuns(leftSub || 'Nền tảng ôn thi chuẩn chương trình', { bold: true, sz: 22, color: T.primaryDark }), { align: 'center', before: 0, after: 20 }) +
          _dkWordPara(_dkTextToWordRuns(leftTagline || 'Học Vững Kiến Thức - Chinh Phục Mọi Kì Thi', { italic: true, sz: 19, color: T.muted }), { align: 'center', before: 0, after: 0 });
        const mastRight =
          _dkWordPara(_dkTextToWordRuns(docTitle, { bold: true, sz: 27, color: T.primaryDark }), { align: 'center', before: 0, after: 25 }) +
          _dkWordPara(_dkTextToWordRuns(examTitle, { bold: true, sz: 23, color: T.ink }), { align: 'center', before: 0, after: 20 }) +
          _dkWordPara(_dkTextToWordRuns(metaLine, { italic: true, sz: 20, color: T.muted }), { align: 'center', before: 0, after: 0 });
        return `<w:tbl><w:tblPr><w:tblW w:w="${T.contentW}" w:type="dxa"/><w:tblBorders><w:top w:val="none"/><w:left w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/><w:bottom w:val="double" w:sz="8" w:space="0" w:color="${T.primary}"/></w:tblBorders></w:tblPr><w:tr><w:trPr><w:cantSplit/></w:trPr>${_dkWordMakeCell(mastLeft, { w: 3900, vAlign: 'top', pt: 20, pb: 95, pl: 40, pr: 90, noBorder: true })}${_dkWordMakeCell(mastRight, { w: 5846, vAlign: 'top', pt: 20, pb: 95, pl: 90, pr: 40, noBorder: true })}</w:tr></w:tbl>`;
      }

      function _dkWordStemParas(labelText, rawText, suffixXml, opts = {}) {
        const T = _DK_WORD_THEME;
        const sz = opts.sz || 23;
        const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n').map(s => s.trimEnd()).filter(Boolean);
        const firstLine = lines.shift() || '';
        const out = [];
        out.push(_dkWordPara(
          _dkTextToWordRuns(labelText, { bold: true, color: opts.labelColor || T.primaryDark, sz }) +
          _dkTextToWordRuns(firstLine, { sz, color: T.ink }) +
          (suffixXml || ''),
          { before: opts.before ?? 120, after: lines.length ? 30 : 50, keepNext: true, keepLines: true }
        ));
        lines.forEach((ln, li) => {
          out.push(_dkWordPara(
            _dkTextToWordRuns(ln, { sz: sz - 1, color: T.body }),
            { left: 240, before: 12, after: li === lines.length - 1 ? 50 : 20, keepNext: li < lines.length - 1 }
          ));
        });
        return out;
      }

      function _dkWordExplanationBlock(expRaw) {
        const T = _DK_WORD_THEME;
        const clean = String(expRaw || '').trim();
        if (!clean) return [];
        const out = [];
        out.push(_dkWordPara(
          _dkTextToWordRuns('Lời giải chi tiết:', { bold: true, color: T.primaryDark, sz: 22 }),
          { left: 180, before: 35, after: 20, fill: T.softBg, leftBorder: T.primary, keepNext: true }
        ));
        const lines = clean.replace(/\r\n/g, '\n').split('\n').map(l => l.trim()).filter(Boolean);
        lines.forEach((line, idx) => {
          const isConc = /^(?:[-•*]\s*)?(?:\*\*)?(?:Chọn đáp án|Đáp án đúng|Kết luận|Vậy\b)/i.test(line);
          const isStep = /^(?:Bước\s+\d+|[a-d]\)\s*(?:Đúng|Sai))/i.test(line);
          out.push(_dkWordPara(
            _dkTextToWordRuns(line.replace(/^[-•*]\s*/, '• '), {
              sz: 21,
              bold: isConc,
              color: isConc ? T.primaryDark : (isStep ? T.ink : T.body)
            }),
            { left: 260, before: 12, after: idx === lines.length - 1 ? 55 : 26, fill: T.softBg, leftBorder: T.primary }
          ));
        });
        return out;
      }

      function _dkWordBuildPackage({ bodyParts, docBadge, examTitle, footerDate, mediaFiles, relsExtra }) {
        const T = _DK_WORD_THEME;
        const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>
        <w:color w:val="${T.body}"/>
        <w:sz w:val="23"/>
        <w:szCs w:val="23"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:before="0" w:after="60" w:line="276" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
</w:styles>`;

        const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr>
      <w:pBdr><w:bottom w:val="double" w:sz="8" w:space="4" w:color="${T.navy}"/></w:pBdr>
      <w:tabs><w:tab w:val="right" w:pos="${T.contentW}"/></w:tabs>
      <w:spacing w:before="0" w:after="60"/>
    </w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:b/><w:color w:val="${T.primaryDark}"/><w:sz w:val="18"/></w:rPr><w:t>${_DK_XML_ESC(docBadge)}</w:t></w:r>
    <w:r><w:tab/></w:r>
    <w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:b/><w:color w:val="${T.primaryDark}"/><w:sz w:val="18"/></w:rPr><w:t>${_DK_XML_ESC((examTitle || '').slice(0, 62))}</w:t></w:r>
  </w:p>
</w:hdr>`;

        const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr>
      <w:pBdr><w:top w:val="single" w:sz="6" w:space="4" w:color="${T.primary}"/></w:pBdr>
      <w:tabs><w:tab w:val="right" w:pos="${T.contentW}"/></w:tabs>
      <w:spacing w:before="60" w:after="0"/>
    </w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:color w:val="${T.primaryDark}"/><w:sz w:val="18"/></w:rPr><w:t>Hệ thống luyện thi DKSCHOOL · Học Vững Kiến Thức${footerDate ? ' · ' + _DK_XML_ESC(footerDate) : ''}</w:t></w:r>
    <w:r><w:tab/></w:r>
    <w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:b/><w:color w:val="${T.primaryDark}"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">Trang </w:t></w:r>
    <w:r><w:fldChar w:fldCharType="begin"/></w:r>
    <w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>
    <w:r><w:fldChar w:fldCharType="separate"/></w:r>
    <w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:b/><w:color w:val="${T.primaryDark}"/><w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r>
    <w:r><w:fldChar w:fldCharType="end"/></w:r>
    <w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:b/><w:color w:val="${T.primaryDark}"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve"> / </w:t></w:r>
    <w:r><w:fldChar w:fldCharType="begin"/></w:r>
    <w:r><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r>
    <w:r><w:fldChar w:fldCharType="separate"/></w:r>
    <w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:b/><w:color w:val="${T.primaryDark}"/><w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r>
    <w:r><w:fldChar w:fldCharType="end"/></w:r>
  </w:p>
</w:ftr>`;

        const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    ${bodyParts.join('\n    ')}
    <w:sectPr>
      <w:headerReference w:type="default" r:id="rIdHdr1"/>
      <w:footerReference w:type="default" r:id="rIdFtr1"/>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="540" w:footer="540"/>
    </w:sectPr>
  </w:body>
</w:document>`;

        const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
</Types>`;

        const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

        const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdSty1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rIdHdr1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
  <Relationship Id="rIdFtr1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
  ${(relsExtra || []).join('\n  ')}
</Relationships>`;

        const zipEntries = [
          { name: '[Content_Types].xml', data: contentTypesXml },
          { name: '_rels/.rels', data: rootRelsXml },
          { name: 'word/_rels/document.xml.rels', data: docRelsXml },
          { name: 'word/styles.xml', data: stylesXml },
          { name: 'word/header1.xml', data: headerXml },
          { name: 'word/footer1.xml', data: footerXml },
          { name: 'word/document.xml', data: docXml },
          ...(mediaFiles || [])
        ];
        return _dkBuildZipBytes(zipEntries);
      }

      async function exportResultToWordDocx(r) {
        if (!r || !r.exam || !Array.isArray(r.breakdown)) {
          showToast('Không có dữ liệu kết quả để xuất Word.', 'warn');
          return;
        }
        showToast('Đang tạo phiếu kết quả Word (.docx) chuẩn DKSCHOOL...', 'info');
        const T = _DK_WORD_THEME;
        const letters = ['A', 'B', 'C', 'D'];
        const labels = ['a', 'b', 'c', 'd'];
        const roman = ['I', 'II', 'III', 'IV', 'V', 'VI'];
        const typeNames = {
          mcq: 'Trắc nghiệm 1 đáp án',
          multi: 'Trắc nghiệm nhiều đáp án',
          tf: 'Trắc nghiệm Đúng / Sai',
          match: 'Ghép hợp (Nối cột)',
          short: 'Trả lời ngắn',
          essay: 'Tự luận'
        };
        const u = state.user || {};
        const stuName = u.name || 'Thí sinh tự do';
        const stuEmail = u.email || '—';
        const stuSchool = u.school || 'Hệ thống DKSCHOOL';
        const stuGrade = u.grade ? ('Lớp ' + u.grade) : 'Lớp 12';
        const submittedDate = new Date().toLocaleString('vi-VN');
        const modeLabel = (r.mode || 'exam') === 'exam' ? 'Thi thật (Có giám sát)' : 'Tự luyện';

        const s10Num = Number(r.score10 || 0);
        const s10 = s10Num.toFixed(2);
        const rankLabel = s10Num >= 9 ? 'Xuất sắc' : (s10Num >= 8 ? 'Giỏi' : (s10Num >= 6.5 ? 'Khá' : (s10Num >= 5 ? 'Trung bình' : 'Cần cố gắng')));
        const correctCnt = r.breakdown.filter(b => b.res.status === 'correct').length;
        const partialCnt = r.breakdown.filter(b => b.res.status === 'partial').length;
        const pendingCnt = r.breakdown.filter(b => b.res.status === 'pending').length;
        const wrongCnt = r.breakdown.length - correctCnt - partialCnt - pendingCnt;

        const groups = [];
        r.breakdown.forEach((b, globalIdx) => {
          const t = (b.q && b.q.type) || 'mcq';
          let g = groups.find(x => x.type === t);
          if (!g) {
            g = { type: t, label: typeNames[t] || 'Câu hỏi', items: [] };
            groups.push(g);
          }
          g.items.push({ b, globalIdx });
        });

        const fmtAns = (q, ans, isCorrect) => {
          if (q.type === 'mcq') {
            const idx = isCorrect ? q.answer : ans;
            return (idx !== undefined && idx !== null && letters[idx]) ? letters[idx] : 'Bỏ trống';
          }
          if (q.type === 'multi') {
            const arr = isCorrect ? (q.answers || []) : (Array.isArray(ans) ? ans : []);
            return arr.length ? arr.map(i => letters[i]).join(', ') : 'Bỏ trống';
          }
          if (q.type === 'tf') {
            const sts = q.statements || [];
            if (isCorrect) return sts.map((st, si) => `${labels[si]}:${st.answer ? 'Đ' : 'S'}`).join(' ');
            const obj = ans || {};
            return sts.map((_, si) => `${labels[si]}:${obj[si] === true ? 'Đ' : (obj[si] === false ? 'S' : '—')}`).join(' ');
          }
          if (q.type === 'match') {
            const ps = q.pairs || [];
            if (isCorrect) return ps.map((p, pi) => `${pi + 1}-${p.answer}`).join(', ');
            const obj = ans || {};
            return ps.map((_, pi) => `${pi + 1}-${obj[pi] || '—'}`).join(', ');
          }
          if (q.type === 'short') return isCorrect ? String(q.answer || '—') : (String(ans || '').trim() || 'Bỏ trống');
          return isCorrect ? 'Giáo viên chấm' : (String(ans || '').trim() ? 'Đã làm tự luận' : 'Bỏ trống');
        };

        const bodyParts = [];
        const mediaFiles = [];
        const relsExtra = [];
        let imgSeq = 1;

        // 1. Unified 2-column Official Masthead
        const subMeta = `Môn ${subjectName(r.exam.subject)} · ${termLabel(r.exam.term)} · ${modeLabel}${r.tinTrack ? ' · ' + tinTrackLabel(r.tinTrack) : ''}`;
        bodyParts.push(_dkWordMasthead({
          leftSub: stuSchool,
          leftTagline: 'Học Vững Kiến Thức - Chinh Phục Mọi Kì Thi',
          docTitle: 'PHIẾU BÁO KẾT QUẢ CHI TIẾT',
          examTitle: r.exam.title || 'Đề thi trực tuyến',
          metaLine: subMeta
        }));
        bodyParts.push(_dkWordPara('', { before: 30, after: 30 }));

        // 2. 2-column Summary Grid: Left Info Card (60%) + Right Score Card (40%)
        const infoRow = (lbl, val, isBoldVal = false) =>
          _dkWordPara(
            _dkTextToWordRuns(`${lbl}: `, { sz: 21, color: T.muted }) +
            _dkTextToWordRuns(String(val), { sz: 21, bold: isBoldVal, color: T.ink }),
            { before: 20, after: 30 }
          );
        const infoBoxXml =
          infoRow('Họ và tên thí sinh', stuName, true) +
          infoRow('Email tài khoản', stuEmail, false) +
          infoRow('Khối lớp · Trường', `${stuGrade} · ${stuSchool}`, false) +
          infoRow('Thời gian làm bài', `${formatTime(r.elapsedSec)} / ${r.exam.duration} phút`, true) +
          infoRow('Ngày giờ nộp bài', submittedDate, false) +
          infoRow('Giám sát phòng thi', `${r.tabSwitches || 0}/3 cảnh báo`, true);

        const scoreBoxXml =
          _dkWordPara(_dkTextToWordRuns(`ĐIỂM TỔNG KẾT (${(r.scaleLabel || 'Thang 10').toUpperCase()})`, { bold: true, sz: 19, color: T.primaryDark }), { align: 'center', before: 20, after: 40 }) +
          _dkWordPara(_dkTextToWordRuns(s10, { bold: true, sz: 52, color: T.primaryDark }), { align: 'center', before: 20, after: 40 }) +
          _dkWordPara(_dkTextToWordRuns(`Điểm thô: ${Number(r.totalEarned || 0).toFixed(2)} / ${Number(r.totalMax || 0).toFixed(2)}đ`, { bold: true, sz: 20, color: T.body }), { align: 'center', before: 10, after: 20 }) +
          _dkWordPara(_dkTextToWordRuns(`Đúng: ${correctCnt} · Một phần: ${partialCnt} · Sai: ${wrongCnt}`, { sz: 19, color: T.muted }), { align: 'center', before: 10, after: 40 }) +
          _dkWordPara(_dkTextToWordRuns(`Xếp loại: ${rankLabel}`, { bold: true, sz: 20, color: 'FFFFFF' }), { align: 'center', before: 20, after: 20, fill: T.primary });

        bodyParts.push(`<w:tbl><w:tblPr><w:tblW w:w="${T.contentW}" w:type="dxa"/><w:tblBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr><w:tr><w:trPr><w:cantSplit/></w:trPr>${_dkWordMakeCell(infoBoxXml, { w: 5800, fill: T.softBg, borderColor: T.skyBorderSoft, borderSz: 8, pt: 100, pb: 100, pl: 140, pr: 140, vAlign: 'center' })}${_dkWordMakeCell(_dkWordPara('', { before: 0, after: 0 }), { w: 180, noBorder: true, pt: 0, pb: 0, pl: 0, pr: 0 })}${_dkWordMakeCell(scoreBoxXml, { w: 3766, fill: T.skyTint, borderColor: T.primary, borderSz: 14, pt: 100, pb: 100, pl: 120, pr: 120, vAlign: 'center' })}</w:tr></w:tbl>`);
        bodyParts.push(_dkWordPara('', { before: 40, after: 40 }));

        // 3. TỔNG HỢP KẾT QUẢ THEO TỪNG PHẦN
        bodyParts.push(_dkWordSectionBanner('TỔNG HỢP KẾT QUẢ THEO TỪNG PHẦN'));
        const partHdr = `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>` +
          _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns('Phần thi', { bold: true, sz: 20, color: T.primaryDark }), { before: 10, after: 10 }), { w: 4100, fill: T.skyTint, borderColor: T.skyBorder }) +
          _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns('Số câu', { bold: true, sz: 20, color: T.primaryDark }), { align: 'center', before: 10, after: 10 }), { w: 1150, fill: T.skyTint, borderColor: T.skyBorder }) +
          _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns('Đúng trọn', { bold: true, sz: 20, color: T.primaryDark }), { align: 'center', before: 10, after: 10 }), { w: 1450, fill: T.skyTint, borderColor: T.skyBorder }) +
          _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns('Điểm đạt', { bold: true, sz: 20, color: T.primaryDark }), { align: 'center', before: 10, after: 10 }), { w: 1750, fill: T.skyTint, borderColor: T.skyBorder }) +
          _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns('Tỉ lệ', { bold: true, sz: 20, color: T.primaryDark }), { align: 'center', before: 10, after: 10 }), { w: 1296, fill: T.skyTint, borderColor: T.skyBorder }) +
          `</w:tr>`;
        const partRows = groups.map((g, gi) => {
          const pEarned = g.items.reduce((acc, x) => acc + Number(x.b.res.earned || 0), 0);
          const pMax = g.items.reduce((acc, x) => acc + Number(x.b.q.points || 0), 0);
          const pOk = g.items.filter(x => x.b.res.status === 'correct').length;
          const pct = pMax > 0 ? Math.round((pEarned / pMax) * 100) : 0;
          const rFill = gi % 2 === 1 ? T.softBg : 'FFFFFF';
          return `<w:tr><w:trPr><w:cantSplit/></w:trPr>` +
            _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(`Phần ${roman[gi] || (gi + 1)}. ${g.label}`, { bold: true, sz: 20, color: T.ink }), { before: 10, after: 10 }), { w: 4100, fill: rFill, borderColor: T.gridBorder }) +
            _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(String(g.items.length), { sz: 20 }), { align: 'center', before: 10, after: 10 }), { w: 1150, fill: rFill, borderColor: T.gridBorder }) +
            _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(`${pOk}/${g.items.length}`, { bold: true, sz: 20, color: T.ok }), { align: 'center', before: 10, after: 10 }), { w: 1450, fill: rFill, borderColor: T.gridBorder }) +
            _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(`${pEarned.toFixed(2)} / ${pMax.toFixed(2)}`, { bold: true, sz: 20, color: T.primaryDark }), { align: 'center', before: 10, after: 10 }), { w: 1750, fill: rFill, borderColor: T.gridBorder }) +
            _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(`${pct}%`, { bold: true, sz: 20 }), { align: 'center', before: 10, after: 10 }), { w: 1296, fill: rFill, borderColor: T.gridBorder }) +
            `</w:tr>`;
        }).join('');
        bodyParts.push(`<w:tbl><w:tblPr><w:tblW w:w="${T.contentW}" w:type="dxa"/></w:tblPr>${partHdr}${partRows}</w:tbl>`);
        bodyParts.push(_dkWordPara('', { before: 40, after: 40 }));

        // 4. BẢNG ĐỐI CHIẾU ĐÁP ÁN CHI TIẾT
        groups.forEach((g, gi) => {
          bodyParts.push(_dkWordSectionBanner(`BẢNG ĐỐI CHIẾU ĐÁP ÁN — PHẦN ${roman[gi] || (gi + 1)}: ${g.label.toUpperCase()}`));
          const dHdr = `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>` +
            _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns('Câu', { bold: true, sz: 20, color: T.primaryDark }), { align: 'center', before: 10, after: 10 }), { w: 950, fill: T.skyTint, borderColor: T.skyBorder }) +
            _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns('Bài làm của bạn', { bold: true, sz: 20, color: T.primaryDark }), { align: 'center', before: 10, after: 10 }), { w: 2800, fill: T.skyTint, borderColor: T.skyBorder }) +
            _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns('Đáp án đúng', { bold: true, sz: 20, color: T.primaryDark }), { align: 'center', before: 10, after: 10 }), { w: 2800, fill: T.skyTint, borderColor: T.skyBorder }) +
            _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns('Điểm', { bold: true, sz: 20, color: T.primaryDark }), { align: 'center', before: 10, after: 10 }), { w: 1450, fill: T.skyTint, borderColor: T.skyBorder }) +
            _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns('Kết quả', { bold: true, sz: 20, color: T.primaryDark }), { align: 'center', before: 10, after: 10 }), { w: 1746, fill: T.skyTint, borderColor: T.skyBorder }) +
            `</w:tr>`;
          const dRows = g.items.map(({ b }, idxInPart) => {
            const q = b.q;
            const st = b.res.status;
            const stTxt = st === 'correct' ? 'Đúng' : (st === 'partial' ? 'Một phần' : (st === 'pending' ? 'Chờ chấm' : 'Sai'));
            const stCol = st === 'correct' ? T.okText : (st === 'partial' ? T.warn : (st === 'pending' ? T.muted : T.err));
            const stBg = st === 'correct' ? T.okBg : (st === 'partial' ? T.warnBg : (st === 'pending' ? 'F1F5F9' : T.errBg));
            const rFill = idxInPart % 2 === 1 ? T.softBg : 'FFFFFF';
            return `<w:tr><w:trPr><w:cantSplit/></w:trPr>` +
              _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(`Câu ${idxInPart + 1}`, { bold: true, sz: 20 }), { align: 'center', before: 8, after: 8 }), { w: 950, fill: rFill, borderColor: T.gridBorder }) +
              _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(fmtAns(q, b.ans, false), { sz: 20, color: T.body }), { align: 'center', before: 8, after: 8 }), { w: 2800, fill: rFill, borderColor: T.gridBorder }) +
              _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(fmtAns(q, b.ans, true), { bold: true, sz: 20, color: T.ok }), { align: 'center', before: 8, after: 8 }), { w: 2800, fill: rFill, borderColor: T.gridBorder }) +
              _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(`${Number(b.res.earned || 0).toFixed(2)}/${Number(q.points || 0).toFixed(2)}`, { sz: 20 }), { align: 'center', before: 8, after: 8 }), { w: 1450, fill: rFill, borderColor: T.gridBorder }) +
              _dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(stTxt, { bold: true, sz: 19, color: stCol }), { align: 'center', before: 8, after: 8 }), { w: 1746, fill: stBg, borderColor: T.gridBorder }) +
              `</w:tr>`;
          }).join('');
          bodyParts.push(`<w:tbl><w:tblPr><w:tblW w:w="${T.contentW}" w:type="dxa"/></w:tblPr>${dHdr}${dRows}</w:tbl>`);
          bodyParts.push(_dkWordPara('', { before: 30, after: 30 }));
        });

        // 5. ĐỀ BÀI & LỜI GIẢI CHI TIẾT TỪNG CÂU
        bodyParts.push(_dkWordSectionBanner('ĐỀ BÀI & LỜI GIẢI CHI TIẾT TỪNG CÂU'));

        for (let gi = 0; gi < groups.length; gi++) {
          const g = groups[gi];
          bodyParts.push(_dkWordPartHeader(`PHẦN ${roman[gi] || (gi + 1)}. ${g.label.toUpperCase()} (${g.items.length} câu)`));

          for (let idxInPart = 0; idxInPart < g.items.length; idxInPart++) {
            const item = g.items[idxInPart].b;
            const q = item.q;
            const st = item.res.status;
            const stLabel = st === 'correct' ? 'ĐÚNG' : (st === 'partial' ? 'ĐÚNG MỘT PHẦN' : (st === 'pending' ? 'CHỜ CHẤM' : 'SAI'));
            const stColor = st === 'correct' ? T.okText : (st === 'partial' ? T.warn : T.err);

            const badgeXml = _dkTextToWordRuns(`  [${stLabel} · ${Number(item.res.earned || 0).toFixed(2)}/${Number(q.points || 0).toFixed(2)}đ]`, { bold: true, color: stColor, sz: 20 });
            bodyParts.push(..._dkWordStemParas(`Câu ${idxInPart + 1}. `, q.text || '', badgeXml, { sz: 23, labelColor: T.primaryDark }));

            if (q.image) {
              const png = await _dkDataUrlToPngBytes(q.image);
              if (png) {
                const rId = `rIdImg${imgSeq}`;
                const fname = `word/media/img${imgSeq}.png`;
                mediaFiles.push({ name: fname, data: png.bytes });
                relsExtra.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/img${imgSeq}.png"/>`);
                bodyParts.push(_dkWordImagePara(rId, png.width, png.height, imgSeq));
                imgSeq++;
              }
            }

            if (q.type === 'mcq' && Array.isArray(q.options)) {
              q.options.forEach((opt, oi) => {
                const isRightOpt = oi === q.answer;
                bodyParts.push(_dkWordPara(
                  _dkTextToWordRuns(`${letters[oi]}. `, { bold: true, sz: 22, color: isRightOpt ? T.ok : T.ink }) +
                  _dkTextToWordRuns(opt, { sz: 22, bold: isRightOpt, color: isRightOpt ? T.ok : T.body }),
                  { left: 320, before: 15, after: 30 }
                ));
              });
            } else if (q.type === 'tf' && Array.isArray(q.statements)) {
              q.statements.forEach((stItem, si) => {
                bodyParts.push(_dkWordPara(
                  _dkTextToWordRuns(`${labels[si]}) `, { bold: true, sz: 22, color: T.ink }) +
                  _dkTextToWordRuns(stItem.text || '', { sz: 22, color: T.body }),
                  { left: 320, before: 15, after: 30 }
                ));
              });
            }

            bodyParts.push(_dkWordPara(
              _dkTextToWordRuns(`Bài làm của bạn: `, { bold: true, sz: 21, color: T.muted }) +
              _dkTextToWordRuns(`${fmtAns(q, item.ans, false)}   |   `, { sz: 21, color: T.ink }) +
              _dkTextToWordRuns(`Đáp án đúng: `, { bold: true, sz: 21, color: T.ok }) +
              _dkTextToWordRuns(fmtAns(q, item.ans, true), { bold: true, sz: 21, color: T.ok }),
              { left: 160, before: 35, after: 35 }
            ));

            bodyParts.push(..._dkWordExplanationBlock(q.explanation));
          }
        }

        // 6. Official 2-column Signature Block
        bodyParts.push(_dkWordPara('', { before: 120, after: 40 }));
        const sigLeft =
          _dkWordPara(_dkTextToWordRuns('Xác nhận của Giáo viên / Phụ huynh', { bold: true, sz: 22, color: T.ink }), { align: 'center', before: 20, after: 40 }) +
          _dkWordPara(_dkTextToWordRuns('(Ký và ghi rõ họ tên)', { italic: true, sz: 20, color: T.subtle }), { align: 'center', before: 0, after: 420 });
        const sigRight =
          _dkWordPara(_dkTextToWordRuns('Thí sinh thực hiện', { bold: true, sz: 22, color: T.ink }), { align: 'center', before: 20, after: 40 }) +
          _dkWordPara(_dkTextToWordRuns('(Ký và ghi rõ họ tên)', { italic: true, sz: 20, color: T.subtle }), { align: 'center', before: 0, after: 320 }) +
          _dkWordPara(_dkTextToWordRuns(stuName, { bold: true, sz: 22, color: T.primaryDark }), { align: 'center', before: 0, after: 20 });
        bodyParts.push(`<w:tbl><w:tblPr><w:tblW w:w="${T.contentW}" w:type="dxa"/><w:tblBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr><w:tr><w:trPr><w:cantSplit/></w:trPr>${_dkWordMakeCell(sigLeft, { w: 4873, vAlign: 'top', noBorder: true })}${_dkWordMakeCell(sigRight, { w: 4873, vAlign: 'top', noBorder: true })}</w:tr></w:tbl>`);

        const bytes = _dkWordBuildPackage({
          bodyParts,
          docBadge: 'PHIẾU KẾT QUẢ BÀI THI — DKSCHOOL',
          examTitle: r.exam.title || 'Đề thi trực tuyến',
          footerDate: submittedDate,
          mediaFiles,
          relsExtra
        });
        const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
        const safeCode = String(r.exam.code || r.exam.id || 'DKSCHOOL').replace(/[^a-zA-Z0-9_-]+/g, '_');
        const fname = `PhieuKetQua_${safeCode}.docx`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
        showToast(`Đã tải xuống ${fname} đồng bộ chuẩn DKSCHOOL & công thức Toán học!`, 'ok');
      }

      async function exportExamToWordDocx(examOrId) {
        const rawEx = await ensureExamLoaded(examOrId);
        if (!rawEx || !Array.isArray(rawEx.questions) || !rawEx.questions.length) {
          showToast('Không thể tải dữ liệu đề thi để xuất Word.', 'warn');
          return;
        }
        showToast('Đang tạo đề thi Word (.docx) đồng bộ chuẩn DKSCHOOL...', 'info');
        const T = _DK_WORD_THEME;
        const letters = ['A', 'B', 'C', 'D'];
        const labels = ['a', 'b', 'c', 'd'];
        const roman = ['I', 'II', 'III', 'IV', 'V', 'VI'];
        const typeNames = {
          mcq: 'Câu trắc nghiệm nhiều phương án lựa chọn',
          multi: 'Câu trắc nghiệm nhiều đáp án',
          tf: 'Câu trắc nghiệm Đúng / Sai',
          match: 'Câu hỏi ghép nối',
          short: 'Câu trắc nghiệm trả lời ngắn',
          essay: 'Tự luận'
        };
        const groups = [];
        rawEx.questions.forEach((q, globalIdx) => {
          const t = (q && q.type) || 'mcq';
          let g = groups.find(x => x.type === t);
          if (!g) {
            g = { type: t, label: typeNames[t] || 'Câu hỏi', items: [] };
            groups.push(g);
          }
          g.items.push({ q, globalIdx });
        });

        const relsExtra = [];
        const mediaFiles = [];
        let nextImgId = 1;
        const addImage = async (dataUrl) => {
          const png = await _dkDataUrlToPngBytes(dataUrl);
          if (!png) return '';
          const id = nextImgId++;
          const rId = `rIdImg${id}`;
          const target = `media/img${id}.png`;
          relsExtra.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${target}"/>`);
          mediaFiles.push({ name: `word/${target}`, data: png.bytes });
          return _dkWordImagePara(rId, png.width, png.height, id);
        };

        const bodyParts = [];
        const subjLabel = typeof subjectName === 'function' ? subjectName(rawEx.subject) : (rawEx.subject || '');
        const termTxt = typeof termLabel === 'function' ? termLabel(rawEx.term) : '';
        const exportedDate = new Date().toLocaleDateString('vi-VN');

        // 1. Unified 2-column Official Masthead (identical visual system to PhieuKetQua)
        bodyParts.push(_dkWordMasthead({
          leftSub: rawEx.author || 'Tài liệu ôn tập chuẩn chương trình',
          leftTagline: 'Học Vững Kiến Thức - Chinh Phục Mọi Kì Thi',
          docTitle: 'ĐỀ ÔN TẬP & KIỂM TRA',
          examTitle: rawEx.title || 'Đề thi trực tuyến',
          metaLine: `Môn ${subjLabel}${termTxt ? ' · ' + termTxt : ''} · Thời gian: ${rawEx.duration || 45} phút · ${rawEx.questions.length} câu`
        }));
        bodyParts.push(_dkWordPara('', { before: 30, after: 30 }));

        // 2. Unified Student Info Box (matching PhieuKetQua soft card)
        const stuRow1 = _dkWordPara(
          _dkTextToWordRuns('Họ và tên thí sinh: ', { bold: true, sz: 21, color: T.muted }) +
          _dkTextToWordRuns('........................................................................', { sz: 21, color: T.subtle }),
          { before: 15, after: 25 }
        ) + _dkWordPara(
          _dkTextToWordRuns('Trường / Lớp: ', { bold: true, sz: 21, color: T.muted }) +
          _dkTextToWordRuns('...............................................................................', { sz: 21, color: T.subtle }),
          { before: 15, after: 15 }
        );
        const stuRow2 = _dkWordPara(
          _dkTextToWordRuns('Số báo danh: ', { bold: true, sz: 21, color: T.muted }) +
          _dkTextToWordRuns('...........................', { sz: 21, color: T.subtle }),
          { before: 15, after: 25 }
        ) + _dkWordPara(
          _dkTextToWordRuns('Mã đề: ', { bold: true, sz: 21, color: T.muted }) +
          _dkTextToWordRuns(String(rawEx.code || rawEx.id), { bold: true, sz: 21, color: T.primaryDark }),
          { before: 15, after: 15 }
        );
        bodyParts.push(`<w:tbl><w:tblPr><w:tblW w:w="${T.contentW}" w:type="dxa"/><w:tblBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr><w:tr><w:trPr><w:cantSplit/></w:trPr>${_dkWordMakeCell(stuRow1, { w: 6146, fill: T.softBg, borderColor: T.skyBorderSoft, borderSz: 8, pt: 85, pb: 85, pl: 140, pr: 120 })}${_dkWordMakeCell(stuRow2, { w: 3600, fill: T.skySoft, borderColor: T.skyBorder, borderSz: 8, pt: 85, pb: 85, pl: 140, pr: 120 })}</w:tr></w:tbl>`);
        bodyParts.push(_dkWordPara('', { before: 40, after: 40 }));

        // 3. ĐỀ BÀI (synchronized section banner + part headers + clean stems & options)
        bodyParts.push(_dkWordSectionBanner('NỘI DUNG ĐỀ THI'));

        for (let gi = 0; gi < groups.length; gi++) {
          const g = groups[gi];
          bodyParts.push(_dkWordPartHeader(`PHẦN ${roman[gi] || (gi + 1)}. ${g.label.toUpperCase()} (${g.items.length} câu)`));
          for (let qi = 0; qi < g.items.length; qi++) {
            const { q } = g.items[qi];
            bodyParts.push(..._dkWordStemParas(`Câu ${qi + 1}. `, q.text || '', '', { sz: 23, labelColor: T.primaryDark }));
            if (q.image) {
              const imgP = await addImage(q.image);
              if (imgP) bodyParts.push(imgP);
            }
            if (q.type === 'mcq' && Array.isArray(q.options)) {
              q.options.forEach((opt, oi) => {
                bodyParts.push(_dkWordPara(
                  _dkTextToWordRuns(`${letters[oi] || (oi + 1)}. `, { bold: true, sz: 22, color: T.ink }) +
                  _dkTextToWordRuns(opt, { sz: 22, color: T.body }),
                  { before: 15, after: 30, left: 320 }
                ));
              });
            } else if (q.type === 'tf' && Array.isArray(q.statements)) {
              q.statements.forEach((st, si) => {
                bodyParts.push(_dkWordPara(
                  _dkTextToWordRuns(`${labels[si] || (si + 1)}) `, { bold: true, sz: 22, color: T.ink }) +
                  _dkTextToWordRuns(st.text || '', { sz: 22, color: T.body }),
                  { before: 15, after: 30, left: 320 }
                ));
              });
            } else if (q.type === 'short') {
              bodyParts.push(_dkWordPara(_dkTextToWordRuns('Đáp số: ........................................', { italic: true, sz: 21, color: T.subtle }), { before: 25, after: 45, left: 320 }));
            }
          }
        }

        bodyParts.push(_dkWordPara(_dkTextToWordRuns('—————— HẾT ——————', { bold: true, sz: 22, color: T.muted }), { align: 'center', before: 180, after: 120 }));

        // 4. Page Break + BẢNG ĐÁP ÁN & HƯỚNG DẪN GIẢI CHI TIẾT
        bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        bodyParts.push(_dkWordSectionBanner('BẢNG ĐÁP ÁN NHANH & HƯỚNG DẪN GIẢI CHI TIẾT'));

        const fmtKey = (q) => {
          if (q.type === 'mcq') return (q.answer !== undefined && letters[q.answer]) ? letters[q.answer] : '—';
          if (q.type === 'tf' && Array.isArray(q.statements)) return q.statements.map((s, i) => `${labels[i]}:${s.answer ? 'Đ' : 'S'}`).join('  ');
          if (q.type === 'short') return String(q.answer ?? '—');
          return '—';
        };

        for (let gi = 0; gi < groups.length; gi++) {
          const g = groups[gi];
          bodyParts.push(_dkWordPartHeader(`PHẦN ${roman[gi] || (gi + 1)}. ${g.label.toUpperCase()}`));

          // Compact multi-column quick answer table (5 pairs per row for MCQ/Short, 2 pairs per row for T/F)
          const pairsPerRow = g.type === 'tf' ? 2 : 5;
          const pairW = Math.floor(T.contentW / pairsPerRow);
          const qColW = Math.floor(pairW * 0.45);
          const aColW = pairW - qColW;
          const rowsXml = [];
          for (let rIdx = 0; rIdx < g.items.length; rIdx += pairsPerRow) {
            const cells = [];
            for (let c = 0; c < pairsPerRow; c++) {
              const idx = rIdx + c;
              if (idx < g.items.length) {
                const { q } = g.items[idx];
                cells.push(_dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(`C${idx + 1}`, { bold: true, sz: 20, color: T.primaryDark }), { align: 'center', before: 8, after: 8 }), { w: qColW, fill: T.skySoft, borderColor: T.gridBorder, pt: 50, pb: 50, pl: 50, pr: 50 }));
                cells.push(_dkWordMakeCell(_dkWordPara(_dkTextToWordRuns(fmtKey(q), { bold: true, sz: 20, color: T.ok }), { align: 'center', before: 8, after: 8 }), { w: aColW, fill: 'FFFFFF', borderColor: T.gridBorder, pt: 50, pb: 50, pl: 50, pr: 50 }));
              } else {
                cells.push(_dkWordMakeCell(_dkWordPara('', { before: 0, after: 0 }), { w: qColW, fill: T.softBg, borderColor: T.gridBorder, pt: 50, pb: 50, pl: 50, pr: 50 }));
                cells.push(_dkWordMakeCell(_dkWordPara('', { before: 0, after: 0 }), { w: aColW, fill: T.softBg, borderColor: T.gridBorder, pt: 50, pb: 50, pl: 50, pr: 50 }));
              }
            }
            rowsXml.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join('')}</w:tr>`);
          }
          bodyParts.push(`<w:tbl><w:tblPr><w:tblW w:w="${T.contentW}" w:type="dxa"/></w:tblPr>${rowsXml.join('')}</w:tbl>`);
          bodyParts.push(_dkWordPara('', { before: 30, after: 30 }));

          // Unified boxed detailed solutions
          for (let qi = 0; qi < g.items.length; qi++) {
            const { q } = g.items[qi];
            const expl = String(q.explanation || '').trim();
            if (!expl) continue;
            bodyParts.push(_dkWordPara(
              _dkTextToWordRuns(`Câu ${qi + 1}. `, { bold: true, sz: 22, color: T.primaryDark }) +
              _dkTextToWordRuns(`Đáp án: ${fmtKey(q)}`, { bold: true, sz: 21, color: T.ok }),
              { before: 90, after: 25, keepNext: true }
            ));
            bodyParts.push(..._dkWordExplanationBlock(expl));
          }
        }

        const bytes = _dkWordBuildPackage({
          bodyParts,
          docBadge: 'ĐỀ ÔN TẬP & LỜI GIẢI — DKSCHOOL',
          examTitle: rawEx.title || 'Đề thi trực tuyến',
          footerDate: exportedDate,
          mediaFiles,
          relsExtra
        });
        const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
        const safeCode = String(rawEx.code || rawEx.id || 'DKSCHOOL').replace(/[^a-zA-Z0-9_-]+/g, '_');
        const fname = `DeThi_${safeCode}.docx`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
        showToast(`Đã tải xuống ${fname} đồng bộ chuẩn DKSCHOOL & công thức Toán học!`, 'ok');
      }

      async function printResultSheet(r) {
        if (!r || !r.exam || !Array.isArray(r.breakdown)) {
          showToast('Không có dữ liệu kết quả để in.', 'warn');
          return;
        }
        const letters = ['A', 'B', 'C', 'D'];
        const labels = ['a', 'b', 'c', 'd'];
        const roman = ['I', 'II', 'III', 'IV', 'V', 'VI'];
        const typeNames = {
          mcq: 'Trắc nghiệm 1 đáp án',
          multi: 'Trắc nghiệm nhiều đáp án',
          tf: 'Trắc nghiệm Đúng / Sai',
          match: 'Ghép hợp (Nối cột)',
          short: 'Trả lời ngắn',
          essay: 'Tự luận'
        };
        const u = state.user || {};
        const stuName = u.name || 'Thí sinh tự do';
        const stuEmail = u.email || '—';
        const stuSchool = u.school || 'Hệ thống DKSCHOOL';
        const stuGrade = u.grade ? ('Lớp ' + u.grade) : 'Lớp 12';
        const submittedDate = new Date().toLocaleString('vi-VN');
        const modeLabel = (r.mode || 'exam') === 'exam' ? 'Thi thật (Có giám sát)' : 'Tự luyện';

        const s10 = Number(r.score10 || 0);
        const rankLabel = s10 >= 9 ? 'Xuất sắc' : (s10 >= 8 ? 'Giỏi' : (s10 >= 6.5 ? 'Khá' : (s10 >= 5 ? 'Trung bình' : 'Cần cố gắng')));
        const correctCnt = r.breakdown.filter(b => b.res.status === 'correct').length;
        const partialCnt = r.breakdown.filter(b => b.res.status === 'partial').length;
        const pendingCnt = r.breakdown.filter(b => b.res.status === 'pending').length;
        const wrongCnt = r.breakdown.length - correctCnt - partialCnt - pendingCnt;

        // Group breakdown by question type in exam order
        const groups = [];
        r.breakdown.forEach((b, globalIdx) => {
          const t = (b.q && b.q.type) || 'mcq';
          let g = groups.find(x => x.type === t);
          if (!g) {
            g = { type: t, label: typeNames[t] || 'Câu hỏi', items: [] };
            groups.push(g);
          }
          g.items.push({ b, globalIdx });
        });

        const fmtUserAns = (q, ans) => {
          if (q.type === 'mcq') return (ans !== undefined && ans !== null && letters[ans]) ? letters[ans] : 'Bỏ trống';
          if (q.type === 'multi') return Array.isArray(ans) && ans.length ? ans.map(i => letters[i]).join(', ') : 'Bỏ trống';
          if (q.type === 'tf') {
            const obj = ans || {};
            return (q.statements || []).map((_, si) => `${labels[si]}:${obj[si] === true ? 'Đ' : (obj[si] === false ? 'S' : '—')}`).join(' ');
          }
          if (q.type === 'match') {
            const obj = ans || {};
            return (q.pairs || []).map((_, pi) => `${pi + 1}-${obj[pi] || '—'}`).join(', ');
          }
          if (q.type === 'short') return String(ans || '').trim() || 'Bỏ trống';
          return String(ans || '').trim() ? 'Đã làm tự luận' : 'Bỏ trống';
        };

        const fmtCorrectAns = (q) => {
          if (q.type === 'mcq') return letters[q.answer] || '—';
          if (q.type === 'multi') return (q.answers || []).map(i => letters[i]).join(', ') || '—';
          if (q.type === 'tf') return (q.statements || []).map((st, si) => `${labels[si]}:${st.answer ? 'Đ' : 'S'}`).join(' ');
          if (q.type === 'match') return (q.pairs || []).map((p, pi) => `${pi + 1}-${p.answer}`).join(', ');
          if (q.type === 'short') return String(q.answer || '—');
          return 'Giáo viên chấm';
        };

        const partSummaryRows = groups.map((g, gi) => {
          const pEarned = g.items.reduce((acc, x) => acc + Number(x.b.res.earned || 0), 0);
          const pMax = g.items.reduce((acc, x) => acc + Number(x.b.res.max || 0), 0);
          const pRight = g.items.filter(x => x.b.res.status === 'correct').length;
          const pct = pMax > 0 ? Math.round((pEarned / pMax) * 100) : 0;
          return `
            <tr>
              <td><strong>Phần ${roman[gi] || (gi + 1)}.</strong> ${esc(g.label)}</td>
              <td class="tc">${g.items.length}</td>
              <td class="tc">${pRight}/${g.items.length}</td>
              <td class="tc"><strong>${pEarned.toFixed(2)} / ${pMax.toFixed(2)}</strong></td>
              <td class="tc">${pct}%</td>
            </tr>
          `;
        }).join('');

        const detailTablesHtml = groups.map((g, gi) => {
          const rows = g.items.map(({ b, globalIdx }) => {
            const st = b.res.status;
            const stBadge = st === 'correct'
              ? '<span class="st-ok">Đúng</span>'
              : (st === 'partial'
                ? '<span class="st-part">Một phần</span>'
                : (st === 'pending' ? '<span class="st-pend">Chờ chấm</span>' : '<span class="st-err">Sai</span>'));
            return `
              <tr>
                <td class="tc"><strong>Câu ${globalIdx + 1}</strong></td>
                <td class="tc mono">${esc(fmtUserAns(b.q, b.userAns))}</td>
                <td class="tc mono ok-txt">${esc(fmtCorrectAns(b.q))}</td>
                <td class="tc mono">${Number(b.res.earned || 0).toFixed(2)} / ${Number(b.res.max || 0).toFixed(2)}</td>
                <td class="tc">${stBadge}</td>
              </tr>
            `;
          }).join('');
          return `
            <div class="sec-title">PHẦN ${roman[gi] || (gi + 1)}. ${esc(g.label.toUpperCase())}</div>
            <table class="res-tbl">
              <thead>
                <tr>
                  <th style="width:12%">Câu</th>
                  <th style="width:28%">Bài làm của thí sinh</th>
                  <th style="width:28%">Đáp án chuẩn</th>
                  <th style="width:16%">Điểm đạt</th>
                  <th style="width:16%">Đánh giá</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          `;
        }).join('');

        const solutionsDetailHtml = groups.map((g, gi) => {
          const cards = g.items.map(({ b, globalIdx }) => {
            const q = b.q;
            const st = b.res.status;
            const statusTxt = st === 'correct' ? 'Đúng trọn điểm' : (st === 'partial' ? 'Đúng một phần' : (st === 'pending' ? 'Chờ GV chấm' : 'Chưa chính xác'));
            const expHtml = q.explanation ? `<div class="sol-note"><strong>Lời giải chi tiết:</strong> ${escNl2Br(q.explanation)}</div>` : '';
            return `
              <div class="sol-card">
                <div class="sol-head">
                  <span><strong>Câu ${globalIdx + 1}.</strong> (${Number(b.res.earned || 0).toFixed(2)}/${Number(b.res.max || 0).toFixed(2)}đ — ${statusTxt})</span>
                  <span>Bạn chọn: <strong>${esc(fmtUserAns(q, b.userAns))}</strong> · Đáp án: <strong class="ok-txt">${esc(fmtCorrectAns(q))}</strong></span>
                </div>
                <div class="sol-stem">${escNl2Br(q.text)}</div>
                ${q.image ? `<div style="margin:6px 0;text-align:center;"><img src="${q.image}" alt="Hình minh họa" style="max-width:85%;max-height:175px;object-fit:contain;border-radius:4px;" /></div>` : ''}
                ${expHtml}
              </div>
            `;
          }).join('');
          return `<div class="sec-title">CHI TIẾT LỜI GIẢI — PHẦN ${roman[gi] || (gi + 1)}. ${esc(g.label.toUpperCase())}</div>${cards}`;
        }).join('');

        const dkLogoSvg = `<svg viewBox="0 0 120 132" width="18" height="18" style="vertical-align:middle;margin-right:6px;flex-shrink:0;"><polygon points="64,14 112,41 112,95 64,122 16,95 16,41" fill="none" stroke="#FB7185" stroke-width="6" stroke-linejoin="round"/><polygon points="58,8 106,35 106,89 58,116 10,89 10,35" fill="#0B1B3F" stroke="#38BDF8" stroke-width="6" stroke-linejoin="round"/><path d="M27 42 V82 M27 42 H37 C48 42 53 50 53 62 C53 74 48 82 37 82 H27" fill="none" stroke="#FFFFFF" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><path d="M64 42 V82 M67 62 L90 40" stroke="#FFFFFF" stroke-width="8.5" stroke-linecap="round"/><path d="M75 66 L86 77" stroke="#5EEAD4" stroke-width="8.5"/><path d="M91 27 L93.2 32.5 L99 34.5 L93.2 36.5 L91 42 L88.8 36.5 L83 34.5 L88.8 32.5 Z" fill="#FDE047"/></svg>`;

        let examParts = { css: '', sheetHtml: '' };
        try {
          examParts = (await printExamSheet(r.exam, { returnBodyOnly: true })) || examParts;
        } catch (_) {}
        const scopedExamCss = examParts.css
          ? examParts.css
              .replace(/@page\s*\{[\s\S]*?\}/g, '')
              .replace(/@media\s+print\s*\{[\s\S]*?\}\s*$/g, '')
              .replace(/body\s*\{[^}]*\}/g, '')
              .replace(/\b(?!\.exam-first-section)(\.(?:sheet-wrap|print-layout|run-head|run-head-left|run-foot|mast-[\w-]+|sec-hd|q-block|q-stem|opts-grid|opt-item|tf-tbl|short-line|essay-lines|code-cmp-tbl|sol-box|sol-box-title|end-mark|ans-key-sec|ak-[\w-]+))\b/g, '.exam-first-section $1')
          : '';

        const printHtmlDoc = `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<title>Phiếu kết quả — ${esc(r.exam.title)}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" crossorigin="anonymous">
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js" crossorigin="anonymous"><\/script>
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/mhchem.min.js" crossorigin="anonymous"><\/script>
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js" crossorigin="anonymous" onload="renderMathInElement(document.body,{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}],ignoredTags:['script','noscript','style','textarea','pre','code'],throwOnError:false});"><\/script>
<style>
  @page { size: A4 portrait; margin: 0 !important; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0; background: #eef4fa; color: #0f172a; font-family: "Times New Roman", Cambria, Georgia, serif; font-size: 12pt; line-height: 1.45; }
  .toolbar { position: sticky; top: 0; z-index: 50; background: #0B1B3F; color: #fff; padding: 10px 18px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; font-family: system-ui, sans-serif; font-size: 12.5px; box-shadow: 0 4px 14px rgba(0,0,0,0.18); }
  .toolbar-group { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .toolbar input[type="text"] { padding: 5px 9px; border-radius: 7px; border: 1px solid #38bdf8; background: #132957; color: #fff; font-size: 12px; font-weight: 600; outline: none; }
  .toolbar label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; font-weight: 600; }
  .btn-print { padding: 7px 16px; border-radius: 999px; border: none; background: linear-gradient(135deg, #0ea5e9, #0284c7); color: #fff; font-weight: 800; font-size: 13px; cursor: pointer; }
  .sheet-wrap { max-width: 210mm; min-height: 297mm; margin: 18px auto 32px; background: #fff; padding: 12mm 15mm 14mm; box-shadow: 0 10px 35px rgba(15,23,42,0.12); border-radius: 6px; }
  table.print-layout { width: 100%; border-collapse: collapse; }
  table.print-layout thead { display: table-header-group; }
  table.print-layout tfoot { display: table-footer-group; }
  .run-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 5px; margin-bottom: 12px; border-bottom: 3px double #0B1B3F; font-size: 10pt; color: #0369A1; font-weight: 700; }
  .run-head-left { display: inline-flex; align-items: center; }
  .run-foot { display: flex; align-items: center; justify-content: space-between; padding-top: 6px; margin-top: 14px; border-top: 1.5px solid #0284C7; font-size: 9.5pt; color: #0369A1; font-weight: 600; }
  .masthead { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 14px; }
  .mast-left { width: 40%; text-align: center; }
  .mast-org { font-weight: 800; font-size: 11pt; text-transform: uppercase; color: #0f172a; }
  .mast-subbrand { font-weight: 800; font-size: 11.5pt; color: #0369A1; margin-top: 2px; }
  .mast-right { width: 60%; text-align: center; }
  .mast-title { font-weight: 800; font-size: 14pt; color: #0369A1; text-transform: uppercase; letter-spacing: 0.4px; }
  .mast-exam { font-weight: 700; font-size: 11.5pt; color: #0f172a; margin-top: 3px; }
  .mast-meta { font-style: italic; font-size: 10.5pt; color: #334155; margin-top: 2px; }
  .summary-grid { display: flex; gap: 12px; margin-bottom: 14px; align-items: stretch; }
  .info-box { flex: 1.45; border: 1.5px solid #bae6fd; background: #f8fafc; border-radius: 8px; padding: 10px 12px; font-size: 11pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .info-row { display: flex; justify-content: space-between; gap: 8px; padding: 2px 0; border-bottom: 1px dotted #cbd5e1; }
  .info-row:last-child { border-bottom: none; }
  .score-box { flex: 1; border: 2px solid #0284C7; background: linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%); border-radius: 8px; padding: 10px 12px; text-align: center; display: flex; flex-direction: column; justify-content: center; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .score-lbl { font-size: 9.5pt; font-weight: 800; text-transform: uppercase; color: #0369A1; }
  .score-big { font-size: 26pt; font-weight: 900; color: #0369A1; line-height: 1.1; margin: 3px 0; font-family: "Consolas", monospace; }
  .score-sub { font-size: 10pt; color: #1e293b; font-weight: 700; }
  .score-rank { display: inline-block; margin: 5px auto 0; padding: 2px 10px; border-radius: 999px; background: #0284C7; color: #fff; font-size: 9.5pt; font-weight: 800; }
  .sec-title { margin: 13px 0 6px; padding: 3px 10px; background: #0284C7; color: #fff; font-weight: 800; font-size: 10.5pt; border-radius: 3px; display: inline-block; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  table.res-tbl { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 10.5pt; }
  table.res-tbl th { background: #e0f2fe; color: #0369A1; font-weight: 800; padding: 5px 7px; border: 1px solid #7dd3fc; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  table.res-tbl td { padding: 4px 7px; border: 1px solid #cbd5e1; }
  table.res-tbl tr:nth-child(even) td { background: #f8fafc; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .tc { text-align: center; }
  .mono { font-family: "Consolas", "Courier New", monospace; font-size: 10pt; }
  .ok-txt { color: #047857; font-weight: 700; }
  .st-ok { display: inline-block; padding: 1px 7px; border-radius: 4px; background: #dcfce7; color: #166534; font-weight: 800; font-size: 9.5pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .st-part { display: inline-block; padding: 1px 7px; border-radius: 4px; background: #fef3c7; color: #92400e; font-weight: 800; font-size: 9.5pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .st-pend { display: inline-block; padding: 1px 7px; border-radius: 4px; background: #e0f2fe; color: #075985; font-weight: 800; font-size: 9.5pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .st-err { display: inline-block; padding: 1px 7px; border-radius: 4px; background: #fee2e2; color: #991b1b; font-weight: 800; font-size: 9.5pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sol-section { display: none; margin-top: 12px; }
  body.show-sol-detail .sol-section { display: block; }
  .exam-first-section { display: none; }
  body.show-exam-first .exam-first-section { display: block; }
  body.show-exam-first .result-sheet-wrap { page-break-before: always; break-before: page; }
  ${scopedExamCss}
  .sol-card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 7px 10px; margin-bottom: 8px; page-break-inside: avoid; font-size: 10.5pt; }
  .sol-head { display: flex; justify-content: space-between; gap: 10px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 5px; font-size: 10pt; color: #0369A1; }
  .sol-stem { color: #0f172a; margin-bottom: 4px; }
  .sol-note { background: #f0f9ff; border-left: 3px solid #0284C7; padding: 5px 8px; font-size: 10pt; color: #1e293b; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sign-row { display: flex; justify-content: space-between; margin-top: 20px; page-break-inside: avoid; text-align: center; font-size: 10.5pt; }
  .sign-col { width: 42%; }
  .sign-space { height: 52px; }
  @media print {
    html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
    .toolbar { display: none !important; }
    .sheet-wrap { margin: 0 !important; padding: 0 !important; box-shadow: none !important; border-radius: 0 !important; max-width: none !important; min-height: auto !important; }
    table.print-layout > thead > tr > td { padding: 10mm 14mm 0 14mm !important; }
    table.print-layout > tbody > tr > td { padding: 0 14mm !important; }
    table.print-layout > tfoot > tr > td { padding: 0 14mm 10mm 14mm !important; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-group">
      <span>Thí sinh: <input type="text" id="rStuNameInp" value="${esc(stuName)}" style="width:175px" /></span>
      <span>Trường: <input type="text" id="rStuSchoolInp" value="${esc(stuSchool)}" style="width:185px" /></span>
      <label><input type="checkbox" id="rShowExamFirstChk" /> Kèm đề thi (Đề trước, kết quả sau)</label>
      <label><input type="checkbox" id="rShowSolChk" /> In kèm lời giải chi tiết</label>
    </div>
    <button type="button" class="btn-print" onclick="window.print()">In phiếu kết quả / Lưu PDF</button>
  </div>

  <div class="exam-first-section">${examParts.sheetHtml || ''}</div>

  <div class="sheet-wrap result-sheet-wrap">
    <table class="print-layout">
      <thead>
        <tr><td>
          <div class="run-head">
            <span class="run-head-left">${dkLogoSvg}<span>PHIẾU KẾT QUẢ BÀI THI — DKSCHOOL</span></span>
            <span>${esc(r.exam.title)}</span>
          </div>
        </td></tr>
      </thead>
      <tbody>
        <tr><td>
          <div class="masthead">
            <div class="mast-left">
              <div class="mast-org">HỆ THỐNG LUYỆN THI DKSCHOOL</div>
              <div class="mast-subbrand sync-school">${esc(stuSchool)}</div>
              <div class="mast-meta">Học Vững Kiến Thức - Chinh Phục Mọi Kì Thi</div>
            </div>
            <div class="mast-right">
              <div class="mast-title">PHIẾU BÁO KẾT QUẢ CHI TIẾT</div>
              <div class="mast-exam">${esc(r.exam.title)}</div>
              <div class="mast-meta">Môn ${esc(subjectName(r.exam.subject))} · ${esc(termLabel(r.exam.term))} · ${esc(modeLabel)}${r.tinTrack ? ' · ' + esc(tinTrackLabel(r.tinTrack)) : ''}</div>
            </div>
          </div>

          <div class="summary-grid">
            <div class="info-box">
              <div class="info-row"><span>Họ và tên thí sinh:</span><strong class="sync-stuname">${esc(stuName)}</strong></div>
              <div class="info-row"><span>Email tài khoản:</span><span class="mono">${esc(stuEmail)}</span></div>
              <div class="info-row"><span>Khối lớp · Trường:</span><span>${esc(stuGrade)} · <span class="sync-school">${esc(stuSchool)}</span></span></div>
              <div class="info-row"><span>Thời gian làm bài:</span><strong>${esc(formatTime(r.elapsedSec))} / ${r.exam.duration} phút</strong></div>
              <div class="info-row"><span>Ngày giờ nộp bài:</span><span>${esc(submittedDate)}</span></div>
              <div class="info-row"><span>Giám sát phòng thi:</span><strong>${r.tabSwitches || 0}/3 cảnh báo</strong></div>
            </div>
            <div class="score-box">
              <div class="score-lbl">Điểm tổng kết (${esc(r.scaleLabel || 'Thang 10')})</div>
              <div class="score-big">${r.score10.toFixed(2)}</div>
              <div class="score-sub">Điểm thô: ${r.totalEarned.toFixed(2)} / ${r.totalMax.toFixed(2)}đ</div>
              <div class="score-sub" style="font-weight:600;margin-top:2px;">Đúng: ${correctCnt} · Một phần: ${partialCnt} · Sai: ${wrongCnt}</div>
              <span class="score-rank">Xếp loại: ${rankLabel}</span>
            </div>
          </div>

          <div class="sec-title">TỔNG HỢP KẾT QUẢ THEO TỪNG PHẦN</div>
          <table class="res-tbl">
            <thead>
              <tr>
                <th style="width:42%;text-align:left;">Phần thi</th>
                <th style="width:12%">Số câu</th>
                <th style="width:15%">Đúng trọn</th>
                <th style="width:18%">Điểm đạt</th>
                <th style="width:13%">Tỉ lệ</th>
              </tr>
            </thead>
            <tbody>${partSummaryRows}</tbody>
          </table>

          ${detailTablesHtml}

          <div class="sol-section">${solutionsDetailHtml}</div>

          <div class="sign-row">
            <div class="sign-col">
              <strong>Xác nhận của Giáo viên / Phụ huynh</strong>
              <div class="sign-space"></div>
              <div style="font-style:italic;color:#64748b;">(Ký và ghi rõ họ tên)</div>
            </div>
            <div class="sign-col">
              <strong>Thí sinh thực hiện</strong>
              <div class="sign-space"></div>
              <div class="sync-stuname" style="font-weight:700;">${esc(stuName)}</div>
            </div>
          </div>
        </td></tr>
      </tbody>
      <tfoot>
        <tr><td>
          <div class="run-foot">
            <span>DKSCHOOL · Phiếu kết quả điện tử xác thực từ hệ thống</span>
            <span>Ngày xuất: ${esc(submittedDate)}</span>
          </div>
        </td></tr>
      </tfoot>
    </table>
  </div>

  <script>
    document.getElementById('rStuNameInp').addEventListener('input', function(e) {
      var v = e.target.value || 'Thí sinh';
      document.querySelectorAll('.sync-stuname').forEach(function(el) { el.textContent = v; });
    });
    document.getElementById('rStuSchoolInp').addEventListener('input', function(e) {
      var v = e.target.value || 'DKSCHOOL';
      document.querySelectorAll('.sync-school').forEach(function(el) { el.textContent = v; });
    });
    document.getElementById('rShowExamFirstChk').addEventListener('change', function(e) {
      document.body.classList.toggle('show-exam-first', e.target.checked);
    });
    document.getElementById('rShowSolChk').addEventListener('change', function(e) {
      document.body.classList.toggle('show-sol-detail', e.target.checked);
    });
  <\/script>
</body>
</html>`;
        openUniversalPrintPreview(printHtmlDoc, `Phiếu kết quả — ${r.exam.title}`, `Phieu-ket-qua-${r.exam.id || 'DKSCHOOL'}`);
      }

      async function printExamSheet(examOrId, opts) {
        const rawEx = await ensureExamLoaded(examOrId);
        if (!rawEx || !Array.isArray(rawEx.questions) || !rawEx.questions.length) {
          showToast('Đề thi chưa có câu hỏi nào để in.', 'warn');
          return;
        }
        const activeCode = (opts && opts.initialCode) ? String(opts.initialCode) : 'GOC';
        const ex = (activeCode && activeCode !== 'GOC') ? prepareExamForCode(rawEx, activeCode) : rawEx;
        const letters = ['A', 'B', 'C', 'D'];
        const labels = ['a', 'b', 'c', 'd'];
        const roman = ['I', 'II', 'III', 'IV', 'V', 'VI'];
        const defaultAuthor = (ex.author || (state.user ? state.user.name : 'DKSCHOOL')).replace(/\s*\(Đề mẫu.*?\)/gi, '').trim() || 'DKSCHOOL';
        const defaultCode = (activeCode && activeCode !== 'GOC')
          ? activeCode
          : String(ex.code || (101 + (Math.abs(String(ex.id || '').split('').reduce((a, c) => a + c.charCodeAt(0), 0)) % 899))).slice(0, 12);
        const examHeadingMap = {
          thpt: 'KỲ THI TỐT NGHIỆP THPT NĂM 2026',
          vsat: 'KỲ THI ĐÁNH GIÁ ĐẦU VÀO ĐẠI HỌC V-SAT 2026',
          hsca: 'KỲ THI ĐGNL CHUYÊN BIỆT H-SCA 2026',
          vact: 'KỲ THI ĐÁNH GIÁ NĂNG LỰC V-ACT 2026',
          spt: 'KỲ THI ĐÁNH GIÁ NĂNG LỰC SPT 2026',
          gk1: 'KIỂM TRA GIỮA HỌC KÌ I',
          ck1: 'KIỂM TRA CUỐI HỌC KÌ I',
          gk2: 'KIỂM TRA GIỮA HỌC KÌ II',
          ck2: 'KIỂM TRA CUỐI HỌC KÌ II'
        };
        const examHeading = examHeadingMap[ex.term] || 'BÀI KIỂM TRA ĐỊNH KÌ DKSCHOOL';

        const sectionDefs = [
          { type: 'mcq', title: 'Câu trắc nghiệm nhiều phương án lựa chọn', note: (n) => `Thí sinh trả lời từ câu 1 đến câu ${n}. Mỗi câu hỏi thí sinh chỉ chọn một phương án.` },
          { type: 'multi', title: 'Câu trắc nghiệm nhiều phương án đúng', note: (n) => `Thí sinh trả lời ${n} câu hỏi. Mỗi câu có thể có từ 2 phương án đúng trở lên.` },
          { type: 'tf', title: 'Câu trắc nghiệm đúng sai', note: (n) => `Thí sinh trả lời từ câu 1 đến câu ${n}. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.` },
          { type: 'match', title: 'Câu hỏi ghép hợp (Nối cột)', note: (n) => `Thí sinh ghép mỗi ý ở Cột I với một phương án tương ứng ở Cột II.` },
          { type: 'short', title: 'Câu trắc nghiệm trả lời ngắn', note: (n) => `Thí sinh trả lời từ câu 1 đến câu ${n} bằng cách ghi đáp số vào phần bài làm.` },
          { type: 'essay', title: 'Phần Tự luận', note: (n) => `Thí sinh trình bày chi tiết bài làm tự luận cho ${n} câu hỏi dưới đây.` }
        ];

        let partIdx = 0;
        const mcqKeys = [];
        const tfKeys = [];
        const otherKeys = [];
        const sectionsHtml = sectionDefs.map(sec => {
          const qs = ex.questions.filter(q => q.type === sec.type);
          if (!qs.length) return '';
          const pNum = roman[partIdx] || String(partIdx + 1);
          partIdx++;

          const qHtml = qs.map((q, idx) => {
            const qNum = idx + 1;
            let detail = '';
            if ((q.type === 'mcq' || q.type === 'multi') && Array.isArray(q.options)) {
              const hasImgOpt = q.options.some(o => String(o || '').startsWith('data:image/'));
              const maxLen = hasImgOpt ? 30 : Math.max(...q.options.map(o => String(o || '').length));
              const cols = hasImgOpt ? 2 : (maxLen <= 14 ? 4 : (maxLen <= 42 ? 2 : 1));
              detail = `<div class="opt-grid cols-${cols}">` + q.options.map((o, oi) => `<div class="opt-item"><span class="opt-letter">${letters[oi]}.</span> <span>${String(o || '').startsWith('data:image/') ? `<img src="${o}" style="max-height:72px;max-width:100%;vertical-align:middle;" />` : esc(o)}</span></div>`).join('') + `</div>`;
              const ansTxt = q.type === 'mcq' ? (letters[q.answer] || '') : ((q.answers || []).map(a => letters[a]).join(', '));
              mcqKeys.push({ num: qNum, ans: ansTxt });
            } else if (q.type === 'tf' && Array.isArray(q.statements)) {
              detail = `<div class="tf-list">` + q.statements.map((st, si) => `<div class="tf-item"><span class="opt-letter">${labels[si]})</span> ${renderRichMathHtml(st.text)}</div>`).join('') + `</div>`;
              const ansTxt = q.statements.map((st, si) => `${labels[si]}:${st.answer ? 'Đ' : 'S'}`).join(' ');
              tfKeys.push({ num: qNum, track: getTfTrack(q), vals: q.statements.map(st => Boolean(st.answer)) });
            } else if (q.type === 'match' && Array.isArray(q.pairs)) {
              const rOpts = q.rightOptions || q.pairs.map(p => p.right);
              detail = `<table class="match-tbl"><thead><tr><th style="width:50%">Cột I</th><th style="width:50%">Cột II</th></tr></thead><tbody>` +
                q.pairs.map((p, pi) => `<tr><td><strong>${pi + 1}.</strong> ${esc(p.left)}</td><td><strong>${letters[pi]}.</strong> ${esc(rOpts[pi] || '')}</td></tr>`).join('') +
                `</tbody></table>`;
              const ansTxt = q.pairs.map((p, pi) => `${pi + 1}-${p.answer}`).join(', ');
              otherKeys.push({ part: pNum, num: qNum, ans: ansTxt });
            } else if (q.type === 'short') {
              detail = `<div class="short-ans">Đáp số: ...............................................</div>`;
              otherKeys.push({ part: pNum, num: qNum, ans: String(q.answer || '') });
            } else {
              detail = `<div class="essay-lines"><div></div><div></div><div></div></div>`;
              otherKeys.push({ part: pNum, num: qNum, ans: 'Tự luận (GV chấm)' });
            }
            const codeTblHtml = q.codeTable ? `
              <table class="code-cmp-tbl">
                <thead><tr><th style="width:50%">${esc(q.codeTable.leftTitle || 'Python')}</th><th style="width:50%">${esc(q.codeTable.rightTitle || 'C++')}</th></tr></thead>
                <tbody><tr><td>${q.codeTable.leftImage ? `<img src="${q.codeTable.leftImage}" style="max-height:220px;max-width:100%;" />` : `<pre>${esc(q.codeTable.leftCode || '')}</pre>`}</td><td>${q.codeTable.rightImage ? `<img src="${q.codeTable.rightImage}" style="max-height:220px;max-width:100%;" />` : `<pre>${esc(q.codeTable.rightCode || '')}</pre>`}</td></tr></tbody>
              </table>
              ${q.codeTable.afterText ? `<div class="q-after">${esc(q.codeTable.afterText).replace(/\n/g, '<br/>')}</div>` : ''}
            ` : '';
            const imgHtml = q.image ? `<div class="q-img-wrap"><img src="${q.image}" alt="Hình câu hỏi" /></div>` : '';
            const solHtml = q.explanation ? `<div class="sol-box"><div class="sol-box-title">Lời giải chi tiết:</div><div>${escNl2Br(q.explanation)}</div></div>` : '';
            return `<div class="q-block"><div class="q-stem"><span class="q-label">Câu ${qNum}.</span> ${escNl2Br(q.text)}</div>${codeTblHtml}${imgHtml}${detail}${solHtml}</div>`;
          }).join('');

          return `
            <div class="part-block">
              <div class="part-header">
                <span class="part-badge">PHẦN ${pNum}.</span>
                <span class="part-title">${sec.title}</span>
              </div>
              <div class="part-note">${sec.note(qs.length)}</div>
              ${qHtml}
            </div>
          `;
        }).join('');


        const buildOfficialAnsKeyHtml = () => {
          let out = '';
          if (mcqKeys.length) {
            const chunkSize = mcqKeys.length <= 12 ? mcqKeys.length : 12;
            let tbls = '';
            for (let i = 0; i < mcqKeys.length; i += chunkSize) {
              const slice = mcqKeys.slice(i, i + chunkSize);
              tbls += `<table class="ak-matrix">
                <thead><tr><th class="ak-lbl">Câu</th>${slice.map(k => `<th>${k.num}</th>`).join('')}</tr></thead>
                <tbody><tr><td class="ak-lbl">Đáp án</td>${slice.map(k => `<td class="ak-mcq-val">${esc(k.ans)}</td>`).join('')}</tr></tbody>
              </table>`;
            }
            out += `<div class="ak-group">
              <div class="ak-subhead"><strong>PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn</strong> <span>(Mỗi câu trả lời đúng được 0,25 điểm)</span></div>
              ${tbls}
            </div>`;
          }
          if (tfKeys.length) {
            const trLabel = (tr) => tr === 'cs' ? 'Khoa học MT (CS)' : (tr === 'ict' ? 'Tin học ƯD (ICT)' : 'Phần chung');
            out += `<div class="ak-group">
              <div class="ak-subhead"><strong>PHẦN II. Câu trắc nghiệm đúng sai</strong> <span>(Đúng 1 ý: 0,1đ · 2 ý: 0,25đ · 3 ý: 0,5đ · 4 ý: 1,0đ)</span></div>
              <table class="ak-tf-tbl">
                <thead>
                  <tr>
                    <th style="width:12%">Câu</th>
                    <th style="width:28%">Nội dung / Phân ban</th>
                    <th style="width:15%">Ý a)</th>
                    <th style="width:15%">Ý b)</th>
                    <th style="width:15%">Ý c)</th>
                    <th style="width:15%">Ý d)</th>
                  </tr>
                </thead>
                <tbody>
                  ${tfKeys.map(k => `
                    <tr>
                      <td class="ak-center"><strong>Câu ${k.num}</strong></td>
                      <td class="ak-center"><span class="ak-track ${k.track || 'chung'}">${trLabel(k.track)}</span></td>
                      ${k.vals.map(v => `<td class="ak-center"><span class="ak-ds ${v ? 'is-d' : 'is-s'}">${v ? 'Đúng' : 'Sai'}</span></td>`).join('')}
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>`;
          }
          if (otherKeys.length) {
            out += `<div class="ak-group">
              <div class="ak-subhead"><strong>PHẦN III. Đáp án câu trả lời ngắn / Tự luận</strong></div>
              <table class="ak-tf-tbl">
                <thead><tr><th style="width:25%">Câu hỏi</th><th>Đáp án / Hướng dẫn</th></tr></thead>
                <tbody>${otherKeys.map(k => `<tr><td class="ak-center"><strong>Phần ${k.part} - Câu ${k.num}</strong></td><td>${esc(k.ans)}</td></tr>`).join('')}</tbody>
              </table>
            </div>`;
          }
          return out;
        };
        const officialAnsKeyHtml = buildOfficialAnsKeyHtml();

        const dkLogoSvg = `<svg viewBox="0 0 120 132" width="18" height="18" style="vertical-align:middle;margin-right:6px;flex-shrink:0;"><polygon points="64,14 112,41 112,95 64,122 16,95 16,41" fill="none" stroke="#FB7185" stroke-width="6" stroke-linejoin="round"/><polygon points="58,8 106,35 106,89 58,116 10,89 10,35" fill="#0B1B3F" stroke="#38BDF8" stroke-width="6" stroke-linejoin="round"/><path d="M27 42 V82 M27 42 H37 C48 42 53 50 53 62 C53 74 48 82 37 82 H27" fill="none" stroke="#FFFFFF" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><path d="M64 42 V82 M67 62 L90 40" stroke="#FFFFFF" stroke-width="8.5" stroke-linecap="round"/><path d="M75 66 L86 77" stroke="#5EEAD4" stroke-width="8.5"/><path d="M91 27 L93.2 32.5 L99 34.5 L93.2 36.5 L91 42 L88.8 36.5 L83 34.5 L88.8 32.5 Z" fill="#FDE047"/></svg>`;

        const printHtmlDoc = `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<title>${esc(ex.title)}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" crossorigin="anonymous">
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js" crossorigin="anonymous"><\/script>
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/mhchem.min.js" crossorigin="anonymous"><\/script>
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js" crossorigin="anonymous" onload="renderMathInElement(document.body,{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}],ignoredTags:['script','noscript','style','textarea','pre','code'],throwOnError:false});"><\/script>
<style>
  @page {
    size: A4 portrait;
    margin: 14mm 14mm;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    background: #eef4fa;
    color: #0f172a;
    font-family: "Times New Roman", Cambria, Georgia, serif;
    font-size: 13pt;
    line-height: 1.5;
  }
  .toolbar {
    position: sticky;
    top: 0;
    z-index: 50;
    background: #0B1B3F;
    color: #fff;
    padding: 10px 18px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 12.5px;
    box-shadow: 0 4px 14px rgba(0,0,0,0.18);
  }
  .toolbar-group { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .toolbar input[type="text"] {
    padding: 5px 9px;
    border-radius: 7px;
    border: 1px solid #38bdf8;
    background: #132957;
    color: #fff;
    font-size: 12px;
    font-weight: 600;
    outline: none;
  }
  .toolbar label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; font-weight: 600; }
  .btn-print {
    padding: 7px 16px;
    border-radius: 999px;
    border: none;
    background: linear-gradient(135deg, #0ea5e9, #0284c7);
    color: #fff;
    font-weight: 800;
    font-size: 13px;
    cursor: pointer;
  }
  .btn-print:hover { filter: brightness(1.08); }
  .sheet-wrap {
    max-width: 210mm;
    min-height: 297mm;
    margin: 18px auto 32px;
    background: #fff;
    padding: 14mm 16mm 16mm;
    box-shadow: 0 10px 35px rgba(15, 23, 42, 0.12);
    border-radius: 6px;
  }
  table.print-layout { width: 100%; border-collapse: collapse; }
  table.print-layout thead { display: table-header-group; }
  table.print-layout tfoot { display: table-footer-group; }

  /* Running Header matching 1000036490 & 1000036491 */
  .run-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 5px;
    margin-bottom: 14px;
    border-bottom: 3px double #0B1B3F;
    font-size: 10.5pt;
    color: #0369A1;
    font-weight: 700;
  }
  .run-head-left { display: inline-flex; align-items: center; }
  .run-head-right { color: #0369A1; font-weight: 700; font-size: 10pt; }

  /* Running Footer */
  .run-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-top: 6px;
    margin-top: 16px;
    border-top: 1.5px solid #0284C7;
    font-size: 9.5pt;
    color: #0369A1;
    font-weight: 600;
  }

  /* Page 1 Official 2-Column Exam Masthead */
  .masthead {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 18px;
    margin-bottom: 18px;
  }
  .mast-left {
    width: 38%;
    text-align: center;
  }
  .mast-org { font-weight: 800; font-size: 11.5pt; text-transform: uppercase; color: #0f172a; }
  .mast-author { font-weight: 800; font-size: 12pt; text-transform: uppercase; color: #0369A1; margin-top: 3px; }
  .mast-code { font-weight: 800; font-size: 11pt; color: #0369A1; margin-top: 4px; display: inline-block; border: 1.5px solid #0284C7; padding: 1px 10px; border-radius: 4px; }

  .mast-right {
    width: 62%;
    text-align: center;
  }
  .mast-exam { font-weight: 800; font-size: 12.5pt; text-transform: uppercase; color: #0f172a; line-height: 1.3; }
  .mast-sub { font-style: italic; font-size: 11.5pt; margin-top: 3px; }
  .mast-time {
    font-style: italic;
    font-size: 11pt;
    margin-top: 2px;
    padding-bottom: 5px;
    display: inline-block;
    border-bottom: 1.5px solid #0f172a;
  }

  /* Section Header Badge */
  .part-block { margin-bottom: 16px; }
  .part-header { display: flex; align-items: center; gap: 10px; margin: 12px 0 4px; }
  .part-badge {
    background: #0284C7;
    color: #fff;
    font-weight: 800;
    font-size: 11pt;
    padding: 2px 10px;
    border-radius: 2px;
    letter-spacing: 0.4px;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .part-title { color: #0369A1; font-weight: 800; font-size: 12pt; }
  .part-note { font-style: italic; font-size: 11.5pt; color: #1e293b; margin-bottom: 10px; }

  /* Question & Options */
  .q-block { margin-bottom: 13px; page-break-inside: avoid; }
  .q-label { color: #0369A1; font-weight: 800; }
  .q-stem { text-align: justify; }
  .q-img-wrap { text-align: center; margin: 8px 0; }
  .q-img-wrap img { max-width: 380px; max-height: 220px; object-fit: contain; }
  .opt-grid { display: grid; gap: 4px 16px; margin-top: 5px; padding-left: 12px; }
  .opt-grid.cols-4 { grid-template-columns: repeat(4, 1fr); }
  .opt-grid.cols-2 { grid-template-columns: repeat(2, 1fr); }
  .opt-grid.cols-1 { grid-template-columns: 1fr; }
  .opt-letter { color: #0369A1; font-weight: 800; }
  .tf-list { margin-top: 5px; padding-left: 16px; }
  .tf-item { margin-bottom: 3px; }
  .match-tbl { width: 100%; border-collapse: collapse; margin-top: 7px; font-size: 11.5pt; }
  .match-tbl th, .match-tbl td { border: 1px solid #0284C7; padding: 5px 8px; text-align: left; }
  .match-tbl th { background: #eaf5ff; color: #0369A1; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .short-ans { margin-top: 5px; padding-left: 14px; font-style: italic; color: #334155; }
  .essay-lines div { border-bottom: 1px dashed #94a3b8; height: 24px; }

  .end-mark { text-align: center; font-weight: 800; letter-spacing: 2px; margin: 22px 0 8px; font-size: 11.5pt; }
  .ak-banner { text-align: center; border: 1.5px solid #0b1b3f; background: #f0f7ff; border-radius: 6px; padding: 8px 12px; margin-bottom: 12px; }
  .ak-banner-title { font-size: 12.5pt; font-weight: 800; color: #0b1b3f; letter-spacing: 0.4px; }
  .ak-banner-sub { font-size: 10pt; color: #334155; margin-top: 2px; }
  .ak-group { margin-bottom: 12px; page-break-inside: avoid; break-inside: avoid; }
  .ak-subhead { font-size: 10.5pt; color: #0b1b3f; margin-bottom: 5px; }
  .ak-subhead span { font-size: 9.5pt; color: #475569; font-style: italic; }
  .ak-matrix, .ak-tf-tbl { width: 100%; border-collapse: collapse; margin-bottom: 6px; font-size: 10.5pt; }
  .ak-matrix th, .ak-matrix td, .ak-tf-tbl th, .ak-tf-tbl td { border: 1px solid #334155; padding: 4px 5px; text-align: center; }
  .ak-matrix thead th, .ak-tf-tbl thead th { background: #e8f3fe; color: #0b1b3f; font-weight: 700; }
  .ak-matrix .ak-lbl { background: #f8fafc; font-weight: 700; color: #0f172a; width: 64px; text-align: left; padding-left: 7px; }
  .ak-mcq-val { font-family: "JetBrains Mono", Consolas, monospace; font-weight: 800; color: #0369a1; font-size: 11pt; }
  .ak-center { text-align: center; }
  .ak-track { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 9pt; font-weight: 700; }
  .ak-track.chung { background: #f1f5f9; color: #334155; }
  .ak-track.cs { background: #e0f2fe; color: #0369a1; }
  .ak-track.ict { background: #ede9fe; color: #6d28d9; }
  .ak-ds { display: inline-block; min-width: 44px; padding: 1px 6px; border-radius: 4px; font-weight: 800; font-size: 10pt; }
  .ak-ds.is-d { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
  .ak-ds.is-s { background: #fff1f2; color: #be123c; border: 1px solid #fecdd3; }
  .ans-key-sec { display: none; margin-top: 22px; padding-top: 14px; border-top: 2px solid #0284C7; page-break-before: always; }
  .ans-key-sec.show { display: block; }
  .ans-key-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px 14px; font-size: 11pt; margin-top: 10px; }

  .code-cmp-tbl {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    margin: 8px 0 8px;
    border: 1px solid #0284C7;
    page-break-inside: avoid;
  }
  .code-cmp-tbl th {
    background: #e0f2fe;
    color: #0369A1;
    font-weight: 800;
    font-size: 10.5pt;
    text-align: center;
    padding: 5px 7px;
    border: 1px solid #0284C7;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .code-cmp-tbl td {
    vertical-align: top;
    padding: 6px 7px;
    border: 1px solid #94a3b8;
    background: #f8fafc;
    overflow: hidden;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .code-cmp-tbl pre {
    margin: 0;
    font-family: "JetBrains Mono", Consolas, "Courier New", monospace;
    font-size: 8.5pt;
    line-height: 1.45;
    white-space: pre !important;
    word-break: normal !important;
    overflow-wrap: normal !important;
    tab-size: 4;
    overflow-x: auto;
  }
  .q-after { margin: 4px 0 6px; }
  .sol-box {
    margin-top: 8px;
    padding: 8px 11px;
    border-left: 3px solid #0284C7;
    background: #f0f9ff;
    border-radius: 4px;
    font-size: 11.5pt;
    line-height: 1.45;
    color: #0f172a;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sol-box-title { font-weight: 800; color: #0369A1; margin-bottom: 2px; }
  body:not(.show-solutions) .sol-box { display: none; }
  .q-block { break-inside: avoid; page-break-inside: avoid; }
  .ans-key-sec { break-before: page; page-break-before: always; }
  @media print {
    html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; height: auto !important; overflow: visible !important; }
    .toolbar { display: none !important; }
    .sheet-wrap { margin: 0 !important; padding: 0 !important; box-shadow: none !important; border-radius: 0 !important; max-width: none !important; min-height: auto !important; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-group">
      <span>Tác giả / GV: <input type="text" id="pAuthorInp" value="${esc(defaultAuthor)}" style="width:170px" /></span>
      <span>Đổi mã đề: <select id="pCodeSwitchSel" style="padding:4px 8px;border-radius:7px;border:1px solid #38bdf8;background:#132957;color:#fff;font-size:12px;font-weight:700;cursor:pointer;">
        <option value="GOC" ${activeCode === 'GOC' ? 'selected' : ''}>Đề gốc</option>
        <option value="101" ${activeCode === '101' ? 'selected' : ''}>Mã 101</option>
        <option value="102" ${activeCode === '102' ? 'selected' : ''}>Mã 102</option>
        <option value="103" ${activeCode === '103' ? 'selected' : ''}>Mã 103</option>
        <option value="104" ${activeCode === '104' ? 'selected' : ''}>Mã 104</option>
        <option value="RAND">Trộn mã ngẫu nhiên</option>
      </select></span>
      <span>Mã in: <input type="text" id="pCodeInp" value="${esc(defaultCode)}" style="width:92px" /></span>
      <label><input type="checkbox" id="pShowKeyChk" /> In kèm bảng đáp án</label>
    <label><input type="checkbox" id="pShowSolChk" /> In kèm lời giải chi tiết</label>
    </div>
    <button type="button" class="btn-print" onclick="window.print()">In đề / Lưu PDF</button>
  </div>

  <div class="sheet-wrap">
    <div class="run-head">
      <span class="run-head-left">${dkLogoSvg}<span>ĐỀ ÔN TẬP TRỰC TUYẾN DKSCHOOL</span></span>
      <span class="run-head-right">Mã đề <span id="syncCode">${esc(defaultCode)}</span> · <span class="sync-author">${esc(defaultAuthor)}</span></span>
    </div>
            <div class="masthead">
              <div class="mast-left">
                <div class="mast-org">HỆ THỐNG DKSCHOOL</div>
                <div class="mast-author sync-author">${esc(defaultAuthor)}</div>
                <div class="mast-code">Mã đề thi: <span id="syncCode">${esc(defaultCode)}</span></div>
              </div>
              <div class="mast-right">
                <div class="mast-exam">${esc(examHeading)}</div>
                <div class="mast-sub">Môn ${esc(subjectName(ex.subject))}, năm học 2026 – 2027</div>
                <div class="mast-time">Thời gian làm bài ${ex.duration} phút, không kể thời gian phát đề</div>
              </div>
            </div>

            ${sectionsHtml}

            <div class="end-mark">---------- HẾT ----------</div>

            <div id="ansKeySection" class="ans-key-sec">
              <div class="ak-banner">
                <div class="ak-banner-title">HƯỚNG DẪN CHẤM &amp; BẢNG ĐÁP ÁN CHÍNH THỨC</div>
                <div class="ak-banner-sub">${esc(ex.title)} · Mã đề <strong class="sync-code-2">${esc(defaultCode)}</strong></div>
              </div>
              ${officialAnsKeyHtml}
            </div>
    <div class="run-foot">
      <span>DKSCHOOL — Trường THCS và THPT Đại An</span>
      <span>► <span class="sync-author">${esc(defaultAuthor)}</span> | Phòng thi trực tuyến DKSCHOOL</span>
    </div>
  </div>

  <script>
    document.getElementById('pAuthorInp').addEventListener('input', function(e) {
      var v = e.target.value || 'DKSCHOOL';
      document.querySelectorAll('.sync-author').forEach(function(el){ el.textContent = v; });
    });
    document.getElementById('pCodeInp').addEventListener('input', function(e) {
      var v = e.target.value || '0101';
      document.getElementById('syncCode').textContent = v;
      document.querySelectorAll('.sync-code-2').forEach(function(el){ el.textContent = v; });
    });
    document.getElementById('pShowKeyChk').addEventListener('change', function(e) {
      document.getElementById('ansKeySection').classList.toggle('show', e.target.checked);
    });
    document.getElementById('pShowSolChk').addEventListener('change', function(e) {
      document.body.classList.toggle('show-solutions', e.target.checked);
    });
  <\/script>
</body>
</html>`;
        if (opts && opts.returnBodyOnly) {
          const stM = printHtmlDoc.match(/<style>([\s\S]*?)<\/style>/i);
          const wrapIdx = printHtmlDoc.indexOf('<div class="sheet-wrap">');
          const scriptIdx = printHtmlDoc.indexOf('<script>', wrapIdx);
          const examWrapHtml = (wrapIdx !== -1 && scriptIdx !== -1) ? printHtmlDoc.slice(wrapIdx, scriptIdx).trim() : '';
          return { css: stM ? stM[1] : '', sheetHtml: examWrapHtml };
        }
        openUniversalPrintPreview(printHtmlDoc, ex.title, `De-thi-${ex.id || 'DKSCHOOL'}-${defaultCode}`);
        const pvFrame = document.getElementById('dkPrintPreviewFrame');
        if (pvFrame) {
          pvFrame.addEventListener('load', () => {
            try {
              const sel = pvFrame.contentDocument && pvFrame.contentDocument.getElementById('pCodeSwitchSel');
              if (sel) {
                sel.addEventListener('change', () => {
                  let nc = sel.value;
                  if (nc === 'RAND') nc = String(101 + Math.floor(Math.random() * 899));
                  printExamSheet(rawEx, { initialCode: nc });
                });
              }
            } catch (_) {}
          });
        }
      }

      async function parseDocxFileToQuestions(file) {
        if (!file || !file.name.toLowerCase().endsWith('.docx')) {
          showToast('Vui lòng chọn tệp Word định dạng .docx.', 'warn');
          return [];
        }
        if (typeof window.JSZip === 'undefined') {
          showToast('Đang tự động nạp thư viện đọc tệp Word (.docx)...', 'info');
          const cdns = [
            'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
            'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
            'https://unpkg.com/jszip@3.10.1/dist/jszip.min.js'
          ];
          for (const src of cdns) {
            if (typeof window.JSZip !== 'undefined') break;
            await new Promise(resolve => {
              const sc = document.createElement('script');
              sc.src = src;
              sc.async = true;
              const timer = setTimeout(resolve, 4500);
              sc.onload = () => { clearTimeout(timer); resolve(); };
              sc.onerror = () => { clearTimeout(timer); resolve(); };
              document.head.appendChild(sc);
            });
          }
          if (typeof window.JSZip === 'undefined') {
            showToast('Không thể tải thư viện đọc .docx do mất kết nối mạng. Bạn có thể sao chép nội dung từ Word và dán vào ô bên dưới.', 'error');
            return [];
          }
        }
        try {
          const buf = await file.arrayBuffer();
          const zip = await window.JSZip.loadAsync(buf);
          const docXmlFile = zip.file('word/document.xml');
          if (!docXmlFile) throw new Error('Invalid docx');
          const xmlStr = await docXmlFile.async('string');
          const parser = new DOMParser();
          const xmlDoc = parser.parseFromString(xmlStr, 'application/xml');

          // Map rId -> embedded data:image/... URI
          const relMap = {};
          const relsFile = zip.file('word/_rels/document.xml.rels');
          if (relsFile) {
            const relDoc = parser.parseFromString(await relsFile.async('string'), 'application/xml');
            const rels = Array.from(relDoc.getElementsByTagName('Relationship'));
            for (const r of rels) {
              const id = r.getAttribute('Id');
              const target = r.getAttribute('Target') || '';
              if (id && target.includes('media/')) {
                const mediaPath = 'word/' + target.replace(/^\/+/, '').replace(/^word\//, '');
                const mf = zip.file(mediaPath);
                if (mf) {
                  const ext = mediaPath.split('.').pop().toLowerCase();
                  const mime = ext === 'png' ? 'image/png' : (ext === 'gif' ? 'image/gif' : 'image/jpeg');
                  const b64 = await mf.async('base64');
                  relMap[id] = `data:${mime};base64,${b64}`;
                }
              }
            }
          }

          // Extract paragraphs in order, preserving answer marks (* before underlined/colored A./B./C./D. or a)/b)/c)/d)) + embedded images
          const paras = Array.from(xmlDoc.getElementsByTagName('w:p'));
          const lines = [];
          const qImgByIndex = {};
          let curQIdx = -1;

          for (const p of paras) {
            const runs = Array.from(p.getElementsByTagName('w:r'));
            let lineText = '';
            let markedPrefix = false;
            const pImgs = [];

            // Find embedded images in this paragraph
            const blips = Array.from(p.getElementsByTagName('a:blip'));
            blips.forEach(b => {
              const rid = b.getAttribute('r:embed');
              if (rid && relMap[rid]) pImgs.push(relMap[rid]);
            });
            const vmls = Array.from(p.getElementsByTagName('v:imagedata'));
            vmls.forEach(v => {
              const rid = v.getAttribute('r:id');
              if (rid && relMap[rid]) pImgs.push(relMap[rid]);
            });

            runs.forEach(r => {
              const tNodes = Array.from(r.getElementsByTagName('w:t'));
              const rText = tNodes.map(n => n.textContent || '').join('');
              const hasTab = r.getElementsByTagName('w:tab').length > 0;
              const rPr = r.getElementsByTagName('w:rPr')[0];
              let isMarked = false;
              if (rPr && rText.trim()) {
                const uNode = rPr.getElementsByTagName('w:u')[0];
                const cNode = rPr.getElementsByTagName('w:color')[0];
                const hNode = rPr.getElementsByTagName('w:highlight')[0];
                if (uNode && uNode.getAttribute('w:val') !== 'none') isMarked = true;
                if (cNode) {
                  const col = String(cNode.getAttribute('w:val') || '').toUpperCase();
                  if (col && !['000000', 'AUTO', 'FFFFFF', '222222', '333333'].includes(col)) isMarked = true;
                }
                if (hNode) isMarked = true;
              }
              if (isMarked && /^\s*([A-D]\.|[a-d]\))/.test(rText)) {
                lineText += (hasTab ? '\t' : '') + '*' + rText.trimStart();
                markedPrefix = true;
              } else {
                lineText += (hasTab ? '\t' : '') + rText;
              }
            });

            const trimmed = lineText.trim();
            if (/^Câu\s+\d+\s*[\.\:\)]/i.test(trimmed)) curQIdx++;
            if (pImgs.length && curQIdx >= 0 && !qImgByIndex[curQIdx]) {
              qImgByIndex[curQIdx] = pImgs[0];
            }
            if (trimmed) lines.push(trimmed);
          }

          const parsed = parseBulkExamText(lines.join('\n'));
          // Attach extracted embedded images to their matching questions
          parsed.forEach((q, idx) => {
            if (qImgByIndex[idx] && !q.image) q.image = qImgByIndex[idx];
          });
          return parsed;
        } catch (err) {
          showToast('Không đọc được file .docx này. Hãy kiểm tra tệp không bị đặt mật khẩu.', 'error');
          return [];
        }
      }

      async function generateExamFromMatrix(cfg) {
        const subject = cfg.subject || 'tin';
        const nBiet = Math.max(0, Number(cfg.nBiet || 0));
        const nHieu = Math.max(0, Number(cfg.nHieu || 0));
        const nVanDung = Math.max(0, Number(cfg.nVanDung || 0));
        const nTf = Math.max(0, Number(cfg.nTf || 0));
        const nShort = Math.max(0, Number(cfg.nShort || 0));

        // Load all exams of selected subject into pool
        const subjExams = getAllExams().filter(e => subject === 'all' || e.subject === subject);
        for (const ex of subjExams) {
          await ensureExamLoaded(ex);
        }

        const seenTexts = new Set();
        const poolMcqBiet = [], poolMcqHieu = [], poolMcqVd = [], poolMcqAny = [];
        const poolTf = [], poolShort = [];

        subjExams.forEach(ex => {
          (ex.questions || []).forEach(q => {
            const key = String(q.text || '').trim().slice(0, 90);
            if (!key || seenTexts.has(key)) return;
            seenTexts.add(key);
            const clone = JSON.parse(JSON.stringify(q));
            delete clone.track;
            delete clone.sectionLabel;
            if (clone.type === 'mcq') {
              const lv = String(clone.level || '').toLowerCase();
              if (lv.includes('biết')) poolMcqBiet.push(clone);
              else if (lv.includes('vận')) poolMcqVd.push(clone);
              else poolMcqHieu.push(clone);
              poolMcqAny.push(clone);
            } else if (clone.type === 'tf') {
              poolTf.push(clone);
            } else if (clone.type === 'short') {
              poolShort.push(clone);
            }
          });
        });

        const pickUnique = (primary, fallback, count, usedIds) => {
          const picked = [];
          const takeFrom = (arr) => {
            for (const item of shuffleArray([...arr])) {
              if (picked.length >= count) break;
              if (usedIds.has(item.id)) continue;
              usedIds.add(item.id);
              picked.push(item);
            }
          };
          takeFrom(primary);
          if (picked.length < count) takeFrom(fallback);
          return picked;
        };

        const used = new Set();
        const chosen = [
          ...pickUnique(poolMcqBiet, poolMcqAny, nBiet, used),
          ...pickUnique(poolMcqHieu, poolMcqAny, nHieu, used),
          ...pickUnique(poolMcqVd, poolMcqAny, nVanDung, used),
          ...pickUnique(poolTf, [], nTf, used),
          ...pickUnique(poolShort, [], nShort, used)
        ];

        return chosen.map((q, idx) => ({ ...q, id: 'mtx-' + Date.now() + '-' + (idx + 1) }));
      }

      // Live Proctoring State & Helpers
      let proctorStudentsCache = [];
      let proctorHeartbeatTick = 0;

      async function sendProctorHeartbeat(status = 'taking', score10 = undefined) {
        if (typeof mysqlApi === 'undefined' || !mysqlApi.ready || !state.examSession || !state.user) return;
        const s = state.examSession;
        const ansCount = s.exam.questions.filter(q => isQuestionAnswered(q, s.answers[q.id])).length;
        try {
          const res = await mysqlApi.post('/api/proctor/heartbeat', {
            examId: s.exam.id,
            examTitle: s.exam.title,
            roomCode: state.activeRoomCode || '',
            userName: state.user.name,
            className: state.user.className || '12A1',
            currentQ: (s.currentIndex || 0) + 1,
            answered: ansCount,
            totalQ: s.exam.questions.length,
            tabSwitches: s.tabSwitches || 0,
            status,
            score10
          });
          if (res && res.forceSubmit && status === 'taking' && !s.submitting) {
            showToast('Giáo viên đã bấm Thu bài toàn phòng! Hệ thống đang tự động nộp bài của bạn...', 'warn');
            submitExam({ autoReason: 'Giáo viên thu bài toàn phòng' });
          }
        } catch {}
      }

      async function refreshLiveProctorData(silent = false) {
        if (typeof mysqlApi === 'undefined' || !mysqlApi.ready) {
          if (!silent) showToast('Tính năng giám sát trực tuyến yêu cầu kết nối máy chủ nhà trường.', 'info');
          return;
        }
        try {
          const r = await fetch('/api/proctor/live', { cache: 'no-store', credentials: 'same-origin' });
          if (r.ok) {
            const data = await r.json();
            if (data && data.ok && Array.isArray(data.students)) {
              proctorStudentsCache = data.students;
              render();
            }
          }
        } catch {}
      }

      function parseBulkExamText(rawText) {
        const lines = String(rawText || '').replace(/\r/g, '').split('\n');
        const questions = [];
        let part = 'mcq'; // 'mcq' | 'tf' | 'short'
        let tfGroup = '';
        let cur = null;

        const flushCur = () => {
          if (!cur) return;
          if (cur.type === 'mcq') {
            while (cur.options.length < 4) cur.options.push('');
            if (cur.options.some(Boolean)) {
              questions.push({
                id: 'bulk-' + Date.now() + '-' + (questions.length + 1),
                type: 'mcq',
                level: 'Thông hiểu',
                points: 0.25,
                text: cur.text.trim(),
                options: cur.options.slice(0, 4),
                answer: typeof cur.answer === 'number' ? cur.answer : 0,
                explanation: cur.explanation.trim()
              });
            }
          } else if (cur.type === 'tf') {
            if (cur.statements.length >= 2) {
              while (cur.statements.length < 4) cur.statements.push({ text: '...', answer: false });
              const obj = {
                id: 'bulk-' + Date.now() + '-' + (questions.length + 1),
                type: 'tf',
                level: 'Vận dụng',
                points: 1,
                text: cur.text.trim(),
                statements: cur.statements.slice(0, 4),
                explanation: cur.explanation.trim()
              };
              if (cur.tfGroup) obj.tfGroup = cur.tfGroup;
              questions.push(obj);
            }
          } else if (cur.type === 'short') {
            if (cur.text.trim()) {
              questions.push({
                id: 'bulk-' + Date.now() + '-' + (questions.length + 1),
                type: 'short',
                level: 'Vận dụng',
                points: 0.5,
                text: cur.text.trim(),
                answer: String(cur.answer || '').trim(),
                explanation: cur.explanation.trim()
              });
            }
          }
          cur = null;
        };

        for (const rawLine of lines) {
          const ln = rawLine.trim();
          if (!ln) continue;

          // Detect Section Headers
          if (/^PHẦN\s+(I|1)\b/i.test(ln) && !/^PHẦN\s+II\b/i.test(ln)) { flushCur(); part = 'mcq'; continue; }
          if (/^PHẦN\s+(II|2)\b/i.test(ln)) { flushCur(); part = 'tf'; tfGroup = ''; continue; }
          if (/^PHẦN\s+(III|3)\b/i.test(ln)) { flushCur(); part = 'short'; continue; }

          if (part === 'tf') {
            if (/Phần\s+chung/i.test(ln) && !/^Câu\s+\d+/i.test(ln)) { tfGroup = 'chung'; continue; }
            if (/Khoa\s+học\s+máy\s+tính|\(CS\)/i.test(ln) && !/^Câu\s+\d+/i.test(ln)) { tfGroup = 'cs'; continue; }
            if (/Tin\s+học\s+ứng\s+dụng|\(ICT\)/i.test(ln) && !/^Câu\s+\d+/i.test(ln)) { tfGroup = 'ict'; continue; }
          }

          // New Question
          const mq = ln.match(/^Câu\s+\d+\s*[\.\:\)]\s*(.*)$/i);
          if (mq) {
            flushCur();
            cur = {
              type: part,
              text: mq[1].trim(),
              options: [],
              statements: [],
              answer: part === 'short' ? '' : null,
              explanation: '',
              tfGroup
            };
            continue;
          }
          if (!cur) continue;

          // Explicit Explanation line
          const mExp = ln.match(/^(?:Lời\s+giải|Giải\s+thích|Hướng\s+dẫn)\s*[\.\:]\s*(.*)$/i);
          if (mExp) { cur.explanation = (cur.explanation + '\n' + mExp[1]).trim(); continue; }

          // Explicit Answer line (Đáp án: A / Đáp án: Đ-S-Đ-S / Đáp án: 12.5)
          const mAns = ln.match(/^(?:Đáp\s+án|ĐA|Đáp\s+số)\s*[\.\:]\s*(.*)$/i);
          if (mAns) {
            const val = mAns[1].trim();
            if (cur.type === 'mcq') {
              const ml = val.match(/^([A-D])/i);
              if (ml) cur.answer = ml[1].toUpperCase().charCodeAt(0) - 65;
            } else if (cur.type === 'tf') {
              const ds = val.toUpperCase().replace(/[^ĐDS]/g, '');
              if (ds.length === 4 && cur.statements.length === 4) {
                for (let i = 0; i < 4; i++) cur.statements[i].answer = (ds[i] === 'Đ' || ds[i] === 'D');
              }
            } else {
              cur.answer = val;
            }
            continue;
          }

          if (cur.type === 'mcq') {
            // Support inline or single-line options: *A. foo   B. bar
            const optPat = /(?:^|(?<=\s))(\*?)([A-D])\.\s*/g;
            const matches = [...ln.replace(/\t/g, '  ').matchAll(optPat)];
            if (matches.length) {
              const normLn = ln.replace(/\t/g, '  ');
              matches.forEach((m, idx) => {
                const isStar = m[1] === '*';
                const letterIdx = m[2].charCodeAt(0) - 65;
                const start = m.index + m[0].length;
                const end = idx + 1 < matches.length ? matches[idx + 1].index : normLn.length;
                const optText = normLn.slice(start, end).trim();
                cur.options[letterIdx] = optText;
                if (isStar) cur.answer = letterIdx;
              });
              continue;
            }
            if (!cur.options.length) cur.text = (cur.text + '\n' + ln).trim();
            else cur.options[cur.options.length - 1] += ' ' + ln;
          } else if (cur.type === 'tf') {
            const ms = ln.match(/^(\*?)([a-d])[\)\.]\s*(.*)$/i);
            if (ms) {
              const isStar = ms[1] === '*';
              let stText = ms[3].trim();
              let isTrue = isStar;
              if (/\s*[\(\[]\s*(?:Đ|Đúng|True|T)\s*[\)\]]\s*$/i.test(stText)) {
                isTrue = true;
                stText = stText.replace(/\s*[\(\[]\s*(?:Đ|Đúng|True|T)\s*[\)\]]\s*$/i, '').trim();
              } else if (/\s*[\(\[]\s*(?:S|Sai|False|F)\s*[\)\]]\s*$/i.test(stText)) {
                isTrue = false;
                stText = stText.replace(/\s*[\(\[]\s*(?:S|Sai|False|F)\s*[\)\]]\s*$/i, '').trim();
              }
              cur.statements.push({ text: stText, answer: isTrue });
              continue;
            }
            if (!cur.statements.length) cur.text = (cur.text + '\n' + ln).trim();
            else cur.statements[cur.statements.length - 1].text += '\n' + ln;
          } else {
            cur.text = (cur.text + '\n' + ln).trim();
          }
        }
        flushCur();
        return questions;
      }

      async function printMultiCodeExamSheets(examOrId, numCodes = 4) {
        const baseEx = await ensureExamLoaded(examOrId);
        if (!baseEx || !Array.isArray(baseEx.questions) || !baseEx.questions.length) {
          showToast('Đề thi chưa có câu hỏi nào để trộn mã đề.', 'warn');
          return;
        }
        const letters = ['A', 'B', 'C', 'D'];
        const labels = ['a', 'b', 'c', 'd'];
        const roman = ['I', 'II', 'III', 'IV', 'V', 'VI'];
        const sectionDefs = [
          { type: 'mcq', title: 'Câu trắc nghiệm nhiều phương án lựa chọn', note: (n) => `Thí sinh trả lời từ câu 1 đến câu ${n}. Mỗi câu hỏi thí sinh chỉ chọn một phương án.` },
          { type: 'multi', title: 'Câu trắc nghiệm nhiều phương án đúng', note: (n) => `Thí sinh trả lời ${n} câu hỏi.` },
          { type: 'tf', title: 'Câu trắc nghiệm đúng sai', note: (n) => `Thí sinh trả lời từ câu 1 đến câu ${n}. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.` },
          { type: 'short', title: 'Câu trắc nghiệm trả lời ngắn', note: (n) => `Thí sinh trả lời từ câu 1 đến câu ${n}.` },
          { type: 'essay', title: 'Phần Tự luận', note: (n) => `Thí sinh trình bày tự luận cho ${n} câu hỏi.` }
        ];

        const variants = [];
        for (let ci = 0; ci < numCodes; ci++) {
          const code = String(101 + ci);
          const shuffled = prepareExamForCode(baseEx, code);
          variants.push({ code, exam: shuffled });
        }

        const sheetsHtml = variants.map((v, vIdx) => {
          let partIdx = 0;
          const sectionsHtml = sectionDefs.map(sec => {
            const qs = v.exam.questions.filter(q => q.type === sec.type);
            if (!qs.length) return '';
            const pNum = roman[partIdx++] || String(partIdx);
            const qHtml = qs.map((q, qi) => {
              let detail = '';
              if ((q.type === 'mcq' || q.type === 'multi') && Array.isArray(q.options)) {
                const hasImg = q.options.some(o => String(o || '').startsWith('data:image/'));
                const maxLen = hasImg ? 30 : Math.max(...q.options.map(o => String(o || '').length));
                const cols = hasImg ? 2 : (maxLen <= 14 ? 4 : (maxLen <= 42 ? 2 : 1));
                detail = `<div class="opt-grid cols-${cols}">` + q.options.map((o, oi) => `<div class="opt-item"><span class="opt-letter">${letters[oi]}.</span> <span>${String(o || '').startsWith('data:image/') ? `<img src="${o}" style="max-height:68px;max-width:100%;vertical-align:middle;" />` : esc(o)}</span></div>`).join('') + `</div>`;
              } else if (q.type === 'tf' && Array.isArray(q.statements)) {
                detail = `<div class="tf-list">` + q.statements.map((st, si) => `<div class="tf-item"><span class="opt-letter">${labels[si]})</span> ${renderRichMathHtml(st.text)}</div>`).join('') + `</div>`;
              } else if (q.type === 'short') {
                detail = `<div class="short-ans">Đáp số: ...............................................</div>`;
              }
              const codeTblHtml = q.codeTable ? `
                <table class="code-cmp-tbl">
                  <thead><tr><th style="width:50%">${esc(q.codeTable.leftTitle || 'Python')}</th><th style="width:50%">${esc(q.codeTable.rightTitle || 'C++')}</th></tr></thead>
                  <tbody><tr><td>${q.codeTable.leftImage ? `<img src="${q.codeTable.leftImage}" style="max-height:200px;max-width:100%;" />` : `<pre>${esc(q.codeTable.leftCode || '')}</pre>`}</td><td>${q.codeTable.rightImage ? `<img src="${q.codeTable.rightImage}" style="max-height:200px;max-width:100%;" />` : `<pre>${esc(q.codeTable.rightCode || '')}</pre>`}</td></tr></tbody>
                </table>
                ${q.codeTable.afterText ? `<div class="q-after">${esc(q.codeTable.afterText).replace(/\n/g, '<br/>')}</div>` : ''}
              ` : '';
              const imgHtml = q.image ? `<div class="q-img-wrap"><img src="${q.image}" alt="Hình câu hỏi" /></div>` : '';
              return `<div class="q-block"><div class="q-stem"><span class="q-label">Câu ${qi + 1}.</span> ${escNl2Br(q.text)}</div>${codeTblHtml}${imgHtml}${detail}</div>`;
            }).join('');
            return `<div class="part-block"><div class="part-header"><span class="part-badge">PHẦN ${pNum}.</span> <span class="part-title">${sec.title}</span></div><div class="part-note">${sec.note(qs.length)}</div>${qHtml}</div>`;
          }).join('');

          return `
            <div class="exam-variant ${vIdx > 0 ? 'page-break' : ''}">
              <div class="mast">
                <div class="mast-left">
                  <div class="mast-org">TRƯỜNG THCS VÀ THPT ĐẠI AN</div>
                  <div class="mast-sub">Hệ thống DKSCHOOL</div>
                  <div class="code-box">MÃ ĐỀ THI: ${v.code}</div>
                </div>
                <div class="mast-right">
                  <div class="mast-exam">${esc(baseEx.title)}</div>
                  <div class="mast-sub">Môn: ${esc(subjectName(baseEx.subject))} · Thời gian làm bài: ${baseEx.duration} phút</div>
                  <div class="mast-sub" style="margin-top:4px;">Họ và tên thí sinh: ......................................................... SBD: ......................</div>
                </div>
              </div>
              ${sectionsHtml}
              <div class="end-mark">---------- HẾT MÃ ĐỀ ${v.code} ----------</div>
            </div>
          `;
        }).join('');

        // Build Master Answer Key Comparison Table for all 4 Codes!
        const mcqCount = variants[0].exam.questions.filter(q => q.type === 'mcq').length;
        const tfCount = variants[0].exam.questions.filter(q => q.type === 'tf').length;
        const shortCount = variants[0].exam.questions.filter(q => q.type === 'short').length;

        let masterKeyHtml = `<div class="exam-variant page-break">
          <div class="ak-banner">
            <div class="ak-banner-title">BẢNG ĐÁP ÁN TỔNG HỢP ${numCodes} MÃ ĐỀ (101 – ${100 + numCodes})</div>
            <div class="ak-banner-sub">${esc(baseEx.title)} · Dành cho Giáo viên chấm bài</div>
          </div>`;

        if (mcqCount > 0) {
          const half = Math.ceil(mcqCount / 2);
          let rowsHtml = '';
          for (let i = 0; i < half; i++) {
            const leftCells = variants.map(v => {
              const q = v.exam.questions.filter(x => x.type === 'mcq')[i];
              return `<td class="ak-mcq-val">${q ? (letters[q.answer] || '') : ''}</td>`;
            }).join('');
            const j = i + half;
            const rightCells = j < mcqCount
              ? `<td class="ak-qnum"><strong>${j + 1}</strong></td>` + variants.map(v => {
                  const q = v.exam.questions.filter(x => x.type === 'mcq')[j];
                  return `<td class="ak-mcq-val">${q ? (letters[q.answer] || '') : ''}</td>`;
                }).join('')
              : `<td colspan="${numCodes + 1}"></td>`;
            rowsHtml += `<tr><td class="ak-qnum"><strong>${i + 1}</strong></td>${leftCells}<td class="ak-sep"></td>${rightCells}</tr>`;
          }
          masterKeyHtml += `<div class="ak-subhead"><strong>PHẦN I. Trắc nghiệm nhiều phương án lựa chọn</strong></div>
            <table class="ak-matrix">
              <thead><tr><th>Câu</th>${variants.map(v => `<th>Mã ${v.code}</th>`).join('')}<th class="ak-sep"></th><th>Câu</th>${variants.map(v => `<th>Mã ${v.code}</th>`).join('')}</tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>`;
        }

        if (tfCount > 0) {
          let tfRows = '';
          for (let i = 0; i < tfCount; i++) {
            const cells = variants.map(v => {
              const q = v.exam.questions.filter(x => x.type === 'tf')[i];
              if (!q) return '<td></td>';
              return `<td>${q.statements.map((st, si) => `${labels[si]}:${st.answer ? '<strong>Đ</strong>' : 'S'}`).join(' ')}</td>`;
            }).join('');
            tfRows += `<tr><td><strong>Câu ${i + 1}</strong></td>${cells}</tr>`;
          }
          masterKeyHtml += `<div class="ak-subhead" style="margin-top:12px;"><strong>PHẦN II. Trắc nghiệm Đúng / Sai</strong></div>
            <table class="ak-matrix">
              <thead><tr><th>Câu</th>${variants.map(v => `<th>Mã ${v.code}</th>`).join('')}</tr></thead>
              <tbody>${tfRows}</tbody>
            </table>`;
        }

        if (shortCount > 0) {
          let shRows = '';
          for (let i = 0; i < shortCount; i++) {
            const cells = variants.map(v => {
              const q = v.exam.questions.filter(x => x.type === 'short')[i];
              return `<td>${q ? esc(q.answer || '') : ''}</td>`;
            }).join('');
            shRows += `<tr><td><strong>Câu ${i + 1}</strong></td>${cells}</tr>`;
          }
          masterKeyHtml += `<div class="ak-subhead" style="margin-top:12px;"><strong>PHẦN III. Trả lời ngắn</strong></div>
            <table class="ak-matrix">
              <thead><tr><th>Câu</th>${variants.map(v => `<th>Mã ${v.code}</th>`).join('')}</tr></thead>
              <tbody>${shRows}</tbody>
            </table>`;
        }
        masterKeyHtml += `</div>`;

        const fullDoc = `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<title>Bộ ${numCodes} mã đề trộn — ${esc(baseEx.title)}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" crossorigin="anonymous">
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js" crossorigin="anonymous"><\/script>
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/mhchem.min.js" crossorigin="anonymous"><\/script>
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js" crossorigin="anonymous" onload="renderMathInElement(document.body,{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}],ignoredTags:['script','noscript','style','textarea','pre','code'],throwOnError:false});"><\/script>
<style>
  @page { size: A4 portrait; margin: 14mm 15mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 14px; background: #eef4fa; color: #0f172a; font-family: "Times New Roman", Georgia, serif; font-size: 12pt; line-height: 1.45; }
  .exam-variant { max-width: 210mm; margin: 0 auto 20px; background: #fff; padding: 14mm 15mm; box-shadow: 0 2px 10px rgba(0,0,0,.08); }
  .page-break { page-break-before: always; break-before: page; }
  @media print { body { background: #fff; padding: 0; } .exam-variant { box-shadow: none; margin: 0; padding: 0; max-width: none; } }
  .mast { display: flex; justify-content: space-between; gap: 14px; border-bottom: 1.5px solid #0b1b3f; padding-bottom: 8px; margin-bottom: 12px; }
  .mast-left { width: 38%; text-align: center; }
  .mast-right { width: 62%; text-align: center; }
  .mast-org, .mast-exam { font-weight: 800; font-size: 11.5pt; color: #0b1b3f; text-transform: uppercase; }
  .mast-sub { font-size: 10pt; color: #334155; }
  .code-box { display: inline-block; margin-top: 5px; border: 1.5px solid #0b1b3f; padding: 2px 10px; font-weight: 800; font-size: 10.5pt; }
  .part-header { margin: 10px 0 3px; font-weight: 800; color: #0b1b3f; font-size: 11.5pt; }
  .part-note { font-style: italic; font-size: 10.5pt; margin-bottom: 8px; color: #334155; }
  .q-block { margin-bottom: 9px; page-break-inside: avoid; }
  .q-label { font-weight: 800; }
  .opt-grid { display: grid; gap: 3px 12px; margin-top: 3px; }
  .opt-grid.cols-4 { grid-template-columns: repeat(4, 1fr); }
  .opt-grid.cols-2 { grid-template-columns: repeat(2, 1fr); }
  .opt-grid.cols-1 { grid-template-columns: 1fr; }
  .opt-letter { font-weight: 800; }
  .tf-list { margin-top: 3px; padding-left: 12px; }
  .tf-item { margin: 2px 0; }
  .short-ans { margin-top: 4px; font-style: italic; }
  .q-img-wrap { text-align: center; margin: 6px 0; }
  .q-img-wrap img { max-width: 92%; max-height: 220px; }
  .code-cmp-tbl { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 6px 0; border: 1px solid #0284C7; }
  .code-cmp-tbl th { background: #e0f2fe; color: #0369A1; font-size: 10pt; padding: 4px; border: 1px solid #0284C7; }
  .code-cmp-tbl td { vertical-align: top; padding: 5px 6px; border: 1px solid #94a3b8; background: #f8fafc; overflow: hidden; }
  .code-cmp-tbl pre { margin: 0; font-family: Consolas, "Courier New", monospace; font-size: 8.4pt; line-height: 1.4; white-space: pre !important; word-break: normal !important; }
  .end-mark { text-align: center; font-weight: 800; margin-top: 14px; font-size: 11pt; }
  .ak-banner { text-align: center; border: 1.5px solid #0b1b3f; background: #f0f7ff; padding: 8px; margin-bottom: 12px; border-radius: 6px; }
  .ak-banner-title { font-weight: 800; font-size: 12.5pt; color: #0b1b3f; }
  .ak-banner-sub { font-size: 10pt; color: #334155; }
  .ak-subhead { font-size: 11pt; color: #0b1b3f; margin-bottom: 5px; }
  .ak-matrix { width: 100%; border-collapse: collapse; font-size: 10.5pt; }
  .ak-matrix th, .ak-matrix td { border: 1px solid #334155; padding: 4px 6px; text-align: center; }
  .ak-matrix thead th { background: #e8f3fe; color: #0b1b3f; font-weight: 800; }
  .ak-mcq-val { font-family: Consolas, monospace; font-weight: 800; color: #0369a1; }
  .ak-sep { width: 10px; background: #f1f5f9; border-top: none !important; border-bottom: none !important; }
</style>
</head>
<body>${sheetsHtml}${masterKeyHtml}</body>
</html>`;

        openUniversalPrintPreview(fullDoc, `Bộ ${numCodes} mã đề trộn (101–${100 + numCodes}) — ${baseEx.title}`, `Bo-${numCodes}-ma-de-${baseEx.id || 'DKSCHOOL'}`);
      }

      function renderTeacherStudio(root) {
        if (!canAccessTeacher()) {
          showToast('Chỉ Giáo viên được Admin cấp quyền hoặc Admin mới vào được Trình tạo đề.', 'warn');
          navigate('dashboard');
          return;
        }
        const d = state.teacherDraft;
        if (d.grade === '10' || d.grade === '11') d.grade = '12';
        const allowedTerms = getTermsForGrade(d.grade);
        if (!allowedTerms.some(t => t.id === d.term)) {
          d.term = allowedTerms[0].id;
          d.subType = SUB_CATS[d.term][1].id;
        }
        const allowedSubjs = getSubjectsForTerm(d.term, d.grade, false);
        if (!allowedSubjs.some(s => s.id === d.subject)) {
          d.subject = allowedSubjs[0].id;
        }
        const subCats = SUB_CATS[d.term] ? SUB_CATS[d.term].filter(c => c.id !== 'all' && c.id !== 'tai-lieu') : [];

        root.innerHTML = `
          <div class="space-y-6 animate-fade">
            <div class="hero-mesh text-white rounded-3xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 shadow-lg">
              <div>
                <div class="text-xs font-bold text-kmint uppercase tracking-wider">Giáo viên</div>
                <h1 class="text-xl sm:text-2xl font-extrabold mt-0.5">Tạo bài kiểm tra mới</h1>
                <p class="text-xs sm:text-sm text-slate-300 mt-1">Soạn câu hỏi trực tiếp, nhập từ tệp Word (.docx) hoặc tạo đề theo ma trận, sau đó đăng vào kho đề.</p>
              </div>
              <div class="flex flex-wrap gap-2">
                <button type="button" id="shuffleDraftBtn" class="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-kyellow">Đảo thứ tự câu</button>
                <button type="button" id="openBulkImportBtn" class="px-3.5 py-2 rounded-xl bg-white text-sky-900 hover:bg-sky-50 text-xs font-extrabold shadow-sm">Nhập từ Word</button>
                <button type="button" id="importDraftJsonBtn" class="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white">Nhập đề có sẵn</button>
                <button type="button" id="exportDraftJsonBtn" class="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white">Sao chép mã đề</button>
                <button type="button" id="printDraftExamBtn" class="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-bold text-white">In đề (PDF)</button>
                <button type="button" id="publishExamBtn" class="px-4 py-2 rounded-xl bg-kmint text-knavy text-xs sm:text-sm font-extrabold hover:bg-teal-300">Đăng bài thi (${d.questions.length} câu)</button>
              </div>
            </div>

                        <!-- ⚡ SMART BULK IMPORT FROM WORD / AZOTA TEXT (30 SECONDS PER EXAM) -->
            <details class="glass-panel rounded-2xl border border-sky-200/80 dark:border-slate-700 overflow-hidden">
              <summary class="px-4 py-3 cursor-pointer flex flex-wrap items-center justify-between gap-2 bg-sky-50/70 dark:bg-slate-800/70 hover:bg-sky-100/70 dark:hover:bg-slate-800 transition-colors select-none">
                <div class="flex items-center gap-2">
                  <span class="px-2 py-0.5 rounded-md bg-sky-600 text-white text-[10px] font-extrabold">NHẬP NHANH</span>
                  <span class="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">Nhập đề từ tệp Word (.docx) hoặc dán văn bản</span>
                </div>
                <span class="text-xs font-bold text-sky-700 dark:text-sky-400">Mở công cụ ▾</span>
              </summary>
              <div class="p-4 space-y-3 bg-white dark:bg-slate-900/60 border-t border-sky-100 dark:border-slate-800">
                <div class="p-3 rounded-xl border-2 border-dashed border-sky-300 dark:border-sky-700 bg-sky-50/60 dark:bg-sky-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div class="text-xs text-sky-950 dark:text-sky-100">
                    <strong>Tải tệp Word (.docx):</strong> Tự động nhận diện câu hỏi, đáp án được gạch chân hoặc tô màu cùng hình ảnh minh họa đính kèm.
                  </div>
                  <label class="px-3.5 py-2 rounded-xl bg-knavy hover:bg-slate-800 text-white text-xs font-extrabold cursor-pointer shrink-0 text-center">
                    Chọn file .docx<input type="file" id="docxDropInput" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" class="hidden" />
                  </label>
                </div>
                <p class="text-xs text-slate-600 dark:text-slate-300">Đánh dấu đáp án đúng bằng dấu <code class="font-mono font-bold text-sky-700">*</code> trước chữ cái (VD: <code class="font-mono">*A.</code>), hoặc ghi <code class="font-mono">Đáp án: A</code> / <code class="font-mono">(Đ)</code> / <code class="font-mono">(S)</code> cuối ý Đúng-Sai. Hỗ trợ cả công thức LaTeX <code class="font-mono">$...$</code> và Hóa học <code class="font-mono">$\ce{H2SO4}$</code>.</p>
                <textarea id="bulkExamTextInput" rows="6" placeholder="PHẦN I&#10;Câu 1. Giá trị của $\int_0^1 2x\,dx$ bằng:&#10;*A. 1&#10;B. 2&#10;C. 0&#10;D. 3&#10;PHẦN II&#10;Câu 1. Xét các phát biểu sau:&#10;a) Nước có công thức $\ce{H2O}$. (Đ)&#10;b) Khí oxi nặng hơn khí $\ce{CO2}$. (S)&#10;c) Axit sunfuric là $\ce{H2SO4}$. (Đ)&#10;d) $2 + 2 = 5$. (S)" class="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs leading-relaxed"></textarea>
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <button type="button" id="btnLoadBulkSample" class="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">Điền đề mẫu</button>
                  <button type="button" id="btnRunBulkImport" class="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-extrabold shadow-sm">Tách câu hỏi và nạp vào đề</button>
                </div>
              </div>
            </details>
            <!-- 🎯 MATRIX EXAM AUTO-GENERATOR (BỘ GD&ĐT SPEC) -->
            <details class="glass-panel rounded-2xl border border-indigo-200/80 dark:border-slate-700 overflow-hidden">
              <summary class="px-4 py-3 cursor-pointer flex flex-wrap items-center justify-between gap-2 bg-indigo-50/60 dark:bg-slate-800/70 hover:bg-indigo-100/60 dark:hover:bg-slate-800 transition-colors select-none">
                <div class="flex items-center gap-2">
                  <span class="px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[10px] font-extrabold">MA TRẬN ĐỀ</span>
                  <span class="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">Tạo đề theo ma trận (Nhận biết – Thông hiểu – Vận dụng)</span>
                </div>
                <span class="text-xs font-bold text-indigo-700 dark:text-indigo-400">Mở công cụ ▾</span>
              </summary>
              <div class="p-4 bg-white dark:bg-slate-900/60 border-t border-indigo-100 dark:border-slate-800 space-y-3">
                <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                  <div>
                    <label class="block font-bold text-slate-600 dark:text-slate-300 mb-1">Môn học</label>
                    <select id="mtxSubjectSel" class="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-bold">
                      <option value="tin">Tin học 12</option>
                      <option value="toan">Toán học 12</option>
                      <option value="sinh">Sinh học 12</option>
                      <option value="all">Tất cả môn</option>
                    </select>
                  </div>
                  <div>
                    <label class="block font-bold text-slate-600 dark:text-slate-300 mb-1">TN Nhận biết</label>
                    <input type="number" id="mtxBietInp" min="0" max="40" value="8" class="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono font-bold" />
                  </div>
                  <div>
                    <label class="block font-bold text-slate-600 dark:text-slate-300 mb-1">TN Thông hiểu</label>
                    <input type="number" id="mtxHieuInp" min="0" max="40" value="12" class="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono font-bold" />
                  </div>
                  <div>
                    <label class="block font-bold text-slate-600 dark:text-slate-300 mb-1">TN Vận dụng</label>
                    <input type="number" id="mtxVdInp" min="0" max="40" value="4" class="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono font-bold" />
                  </div>
                  <div>
                    <label class="block font-bold text-slate-600 dark:text-slate-300 mb-1">Đúng / Sai</label>
                    <input type="number" id="mtxTfInp" min="0" max="10" value="4" class="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono font-bold" />
                  </div>
                  <div>
                    <label class="block font-bold text-slate-600 dark:text-slate-300 mb-1">Trả lời ngắn</label>
                    <input type="number" id="mtxShortInp" min="0" max="10" value="0" class="w-full px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono font-bold" />
                  </div>
                </div>
                <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span class="text-[11px] text-slate-500">Chọn ngẫu nhiên câu hỏi không trùng lặp từ ngân hàng đề hiện có.</span>
                  <button type="button" id="btnGenerateMatrixExam" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-extrabold shadow-sm">Tạo đề theo ma trận</button>
                </div>
              </div>
            </details>


            <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div class="lg:col-span-7 space-y-5">
                <section class="glass-panel rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
                  <h2 class="font-bold text-sm text-knavy dark:text-white flex items-center gap-2">
                    <span class="w-6 h-6 rounded-full bg-knavy text-white font-mono text-xs flex items-center justify-center">1</span>
                    Thông tin bài kiểm tra
                  </h2>
                  <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Tên đề thi</label>
                    <input type="text" id="tTitle" value="${esc(d.title)}" placeholder="VD: Kiểm tra Giữa kì 1 Toán 12 — Lớp 12A1" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:ring-2 focus:ring-ksky outline-none" />
                  </div>
                  <div class="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Khối lớp</label>
                      <select id="tGrade" class="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold">
                        <option value="12" ${d.grade === '12' ? 'selected' : ''}>Lớp 12</option>
                        <option value="rieng" ${d.grade === 'rieng' ? 'selected' : ''}>Các kì thi riêng</option>
                      </select>
                    </div>
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Môn học</label>
                      <select id="tSubject" class="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold">
                        ${allowedSubjs.map(s => `<option value="${s.id}" ${d.subject === s.id ? 'selected' : ''}>${s.name}</option>`).join('')}
                      </select>
                    </div>
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Kỳ thi</label>
                      <select id="tTerm" class="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold">
                        ${getTermsForGrade(d.grade).map(t => `<option value="${t.id}" ${d.term === t.id ? 'selected' : ''}>${t.label}</option>`).join('')}
                      </select>
                    </div>
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Loại bài thi</label>
                      <select id="tSubType" class="w-full px-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold">
                        ${subCats.map(sc => `<option value="${sc.id}" ${d.subType === sc.id ? 'selected' : ''}>${sc.label}</option>`).join('')}
                      </select>
                    </div>
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Thời gian (phút)</label>
                      <input type="number" id="tDuration" min="5" max="180" value="${d.duration}" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono font-bold" />
                    </div>
                  </div>
                </section>

                <section class="glass-panel rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
                  <h2 class="font-bold text-sm text-knavy dark:text-white flex items-center gap-2">
                    <span class="w-6 h-6 rounded-full bg-kskyDark text-white font-mono text-xs flex items-center justify-center">2</span>
                    Nhập câu hỏi và chọn dạng bài
                  </h2>
                  <div>
                    <div class="mb-2 p-2.5 rounded-2xl bg-sky-50/70 dark:bg-slate-800/70 border border-sky-200/80 dark:border-slate-700 space-y-2">
                      <div class="flex flex-wrap items-center justify-between gap-1.5">
                        <span class="text-[11px] font-extrabold text-sky-800 dark:text-sky-300">∑ Trình chèn công thức MathType / LaTeX / Hóa học:</span>
                        <div class="flex flex-wrap gap-1" id="mathPackTabs">
                          ${Object.entries(SUBJECT_SYMBOL_PACKS).map(([k, pack], idx) => `
                            <button type="button" data-math-pack="${k}" class="math-pack-tab px-2 py-0.5 rounded-lg text-[11px] font-bold transition-colors ${idx === 0 ? 'bg-sky-600 text-white' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-sky-400'}">${pack.label}</button>
                          `).join('')}
                        </div>
                      </div>
                      <div id="mathPackButtons" class="flex flex-wrap gap-1">
                        ${SUBJECT_SYMBOL_PACKS.toan.items.map(it => `<button type="button" data-sym="${esc(it.v)}" title="${esc(it.tip)}" class="math-sym-btn px-2 py-1 rounded-lg bg-white dark:bg-slate-900 hover:bg-sky-100 dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700 font-mono text-xs font-bold text-knavy dark:text-ksky transition-colors">${esc(it.t)}</button>`).join('')}
                      </div>
                    </div>
                    <textarea id="qTextInput" rows="3" placeholder="Nhập nội dung câu hỏi tại đây (có thể dán trực tiếp hình ảnh bằng Ctrl+V)..." class="w-full p-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:ring-2 focus:ring-ksky outline-none"></textarea>
                    <div id="qMathLivePreviewWrap" class="hidden mt-1.5 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-slate-700 text-sm">
                      <div class="text-[10px] font-extrabold uppercase tracking-wider text-sky-700 dark:text-sky-400 mb-1">Xem trước công thức (MathType / LaTeX):</div>
                      <div id="qMathLivePreview" class="text-slate-900 dark:text-white leading-relaxed"></div>
                    </div>

                    <!-- Image Upload & Preview for Geometry / Diagrams -->
                    <div class="mt-2.5 p-3 rounded-xl bg-sky-50/70 dark:bg-slate-800/70 border border-sky-200/80 dark:border-slate-700 space-y-2.5">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                          <span>Hình minh họa (Hình học, đồ thị, sơ đồ...)</span>
                        </div>
                        <div class="flex items-center gap-2">
                          <label for="qImageFileInput" class="cursor-pointer px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition-colors">
                            + Tải ảnh lên
                          </label>
                          <input type="file" id="qImageFileInput" accept="image/*" class="hidden" />
                          ${d.currentQImage ? '<button type="button" id="removeQImageBtn" class="px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 text-xs font-bold hover:bg-rose-100">Xóa ảnh</button>' : ''}
                        </div>
                      </div>
                      ${d.currentQImage ? `
                        <div class="flex justify-center pt-1">
                          <img src="${d.currentQImage}" alt="Xem trước hình câu hỏi" class="mx-auto max-h-48 max-w-full rounded-xl border border-sky-200 dark:border-slate-600 bg-white object-contain shadow-sm" />
                        </div>
                      ` : '<p class="text-[11px] text-slate-600 dark:text-slate-300">Tùy chọn: Bấm <strong>+ Tải ảnh lên</strong> hoặc chụp màn hình hình vẽ rồi nhấn <strong>Ctrl+V</strong> vào ô câu hỏi.</p>'}
                    </div>
                  </div>

                  ${(() => {
                    const bp = getExamBlueprint(d.term, d.subject);
                    if (!bp.allowedTypes.includes(d.currentQType)) d.currentQType = bp.allowedTypes[0];
                    const typeMeta = {
                      mcq: { label: 'TN 4 lựa chọn', sub: 'Chọn 1 đáp án A–D', activeCls: 'bg-kskyDark text-white border-kskyDark' },
                      multi: { label: 'TN nhiều đáp án', sub: 'Chọn từ 2 ý đúng', activeCls: 'bg-indigo-600 text-white border-indigo-600' },
                      tf: { label: 'Đúng / Sai', sub: '4 mệnh đề a, b, c, d', activeCls: 'bg-teal-600 text-white border-teal-600' },
                      match: { label: 'Ghép hợp (4 cặp)', sub: 'Nối Cột I với Cột II', activeCls: 'bg-sky-700 text-white border-sky-700' },
                      short: { label: 'Trả lời ngắn', sub: 'Tự điền đáp số', activeCls: 'bg-amber-500 text-knavy border-amber-500' },
                      essay: { label: d.term === 'vsat' ? 'Viết luận Văn' : 'Tự luận', sub: 'Giáo viên trực tiếp chấm', activeCls: 'bg-rose-600 text-white border-rose-600' }
                    };
                    return `
                      <div class="p-3 rounded-xl bg-sky-50/85 dark:bg-sky-950/40 border border-sky-200/80 dark:border-sky-800 text-xs space-y-1">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <span class="font-extrabold text-sky-900 dark:text-sky-200">Cấu trúc chuẩn: ${esc(bp.name)}</span>
                          <span class="px-2 py-0.5 rounded-md bg-sky-600 text-white font-mono text-[11px] font-bold">${esc(bp.scaleLabel)}</span>
                        </div>
                        <p class="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">${esc(bp.ruleText)}</p>
                      </div>
                      <div>
                        <div class="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-2">Chọn dạng câu hỏi theo cấu trúc ${esc(bp.name)}:</div>
                        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          ${bp.allowedTypes.map(id => {
                            const t = typeMeta[id];
                            return `<button type="button" data-qtype="${id}" class="qtype-pill p-2.5 rounded-xl border text-left transition-all ${d.currentQType === id ? t.activeCls + ' shadow-sm' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-slate-400'}"><div class="text-xs font-bold">${t.label}</div><div class="text-[10px] opacity-85 mt-0.5">${t.sub}</div></button>`;
                          }).join('')}
                        </div>
                      </div>
                    `;
                  })()}

                  <div id="dynamicAnswerFields" class="p-4 rounded-xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                    ${renderTeacherAnswerBuilder(d.currentQType, d.term, d.subject)}
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Chuyên đề</label>
                      <input type="text" id="qTopicInput" placeholder="VD: Khảo sát hàm số" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                    </div>
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Mức độ tư duy</label>
                      <select id="qLevelInput" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold">
                        <option value="Nhận biết">Nhận biết</option>
                        <option value="Thông hiểu">Thông hiểu</option>
                        <option value="Vận dụng">Vận dụng</option>
                        <option value="Vận dụng cao">Vận dụng cao</option>
                      </select>
                    </div>
                    <div>
                      <label for="qPointsInput" class="block text-xs font-bold text-sky-800 dark:text-sky-300 mb-1">Điểm câu hỏi <span class="text-rose-500">*</span></label>
                      <input type="number" id="qPointsInput" step="0.05" min="0.05" max="100" value="" placeholder="Nhập điểm..." class="w-full px-3 py-2 rounded-xl border-2 border-sky-200 dark:border-sky-800 bg-sky-50/50 dark:bg-slate-800 font-mono text-xs font-extrabold text-sky-900 dark:text-sky-200 placeholder:text-slate-400 placeholder:font-sans placeholder:font-normal outline-none focus:border-sky-500" />
                    </div>
                  </div>

                  <div class="space-y-2">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <label for="qExplainInput" class="block text-xs font-semibold text-slate-600 dark:text-slate-400">Lời giải chi tiết</label>
                      <div class="flex flex-wrap items-center gap-1.5">
                        <label for="qExplainImageFileInput" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300 text-xs font-bold cursor-pointer transition-colors">
                          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
                          <span>${d.currentQExplainImage ? 'Đổi ảnh' : 'Tải ảnh'}</span>
                        </label>
                        <input type="file" id="qExplainImageFileInput" accept="image/*" class="hidden" />
                        <label for="qExplainFileInput" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-300 text-xs font-bold cursor-pointer transition-colors">
                          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13"/></svg>
                          <span>${d.currentQExplainFile ? 'Đổi file' : 'Tải file'}</span>
                        </label>
                        <input type="file" id="qExplainFileInput" accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip" class="hidden" />
                      </div>
                    </div>
                    <textarea id="qExplainInput" rows="2" placeholder="Nhập lời giải, hướng dẫn chấm hoặc dán trực tiếp ảnh lời giải (Ctrl+V)..." class="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"></textarea>
                    ${d.currentQExplainImage ? `
                      <div class="p-3 rounded-xl bg-sky-50/70 dark:bg-slate-800/80 border border-sky-200/80 dark:border-slate-700 space-y-2">
                        <div class="flex items-center justify-between gap-2">
                          <span class="text-[11px] font-bold text-sky-800 dark:text-sky-300">Ảnh lời giải đã đính kèm</span>
                          <button type="button" id="removeQExplainImageBtn" class="text-[11px] font-bold text-rose-600 dark:text-kcoral hover:underline">✕ Xóa ảnh lời giải</button>
                        </div>
                        <img src="${d.currentQExplainImage}" alt="Xem trước ảnh lời giải" class="mx-auto block max-h-44 max-w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white object-contain p-1" />
                      </div>
                    ` : ''}
                    ${d.currentQExplainFile ? `
                      <div class="p-3 rounded-xl bg-indigo-50/70 dark:bg-slate-800/80 border border-indigo-200/80 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                        <div class="flex items-center gap-2 min-w-0">
                          <svg class="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13"/></svg>
                          <div class="min-w-0">
                            <div class="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">${esc(d.currentQExplainFile.name)}</div>
                            <div class="text-[10px] text-slate-500 dark:text-slate-400">${formatFileSize(d.currentQExplainFile.size)}</div>
                          </div>
                        </div>
                        <div class="flex items-center gap-2.5 shrink-0">
                          <a href="${d.currentQExplainFile.dataUrl}" download="${esc(d.currentQExplainFile.name)}" class="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:underline">Tải xuống</a>
                          <button type="button" id="removeQExplainFileBtn" class="text-[11px] font-bold text-rose-600 dark:text-kcoral hover:underline">✕ Xóa file</button>
                        </div>
                      </div>
                    ` : ''}
                  </div>

                  <div class="flex gap-2">
                    <button type="button" id="addQuestionToDraftBtn" class="flex-1 py-3 rounded-xl bg-knavy hover:bg-slate-800 text-white font-bold text-sm transition-colors">${d.editingIdx !== null ? `Lưu chỉnh sửa Câu ${d.editingIdx + 1}` : '+ Thêm câu hỏi vào đề thi'}</button>
                    ${d.editingIdx !== null ? '<button type="button" id="cancelEditQBtn" class="px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800">Hủy sửa</button>' : ''}
                  </div>
                </section>
              </div>

              <aside class="lg:col-span-5 glass-panel rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
                <div class="flex items-center justify-between pb-3 border-b border-slate-200/70 dark:border-slate-800">
                  <div>
                    <h2 class="font-bold text-sm text-knavy dark:text-white">Xem trước đề thi (${d.questions.length} câu)</h2>
                    <p class="text-[11px] text-slate-600 dark:text-slate-300">${esc(d.title || 'Chưa đặt tên đề')} · ${d.duration} phút</p>
                  </div>
                  <span class="font-mono text-xs font-bold text-teal-700 dark:text-kmint">${(Math.round(d.questions.reduce((acc, q) => acc + (q.points || 0), 0) * 10) / 10).toFixed(1)}đ</span>
                </div>
                <div id="bulkImportBox" class="hidden p-3.5 rounded-2xl bg-sky-50/90 dark:bg-slate-800 border border-sky-200 dark:border-slate-700 space-y-2.5">
                  <div class="flex items-center justify-between gap-2">
                    <label class="text-xs font-extrabold text-sky-900 dark:text-sky-300">Dán nhanh nhiều câu hỏi từ Word / Google Docs:</label>
                    <button type="button" id="fillBulkSampleBtn" class="text-[11px] font-bold text-sky-700 dark:text-sky-300 hover:underline">Điền mẫu</button>
                  </div>
                  <textarea id="bulkImportTextarea" rows="5" placeholder="Câu 1: 2 + 2 bằng mấy?&#10;A. 3&#10;B. 4&#10;C. 5&#10;D. 6&#10;Đáp án: B&#10;Lời giải: 2 + 2 = 4." class="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono text-[11px] leading-relaxed"></textarea>
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] text-slate-500 dark:text-slate-400">Hỗ trợ Câu 1: / A. B. C. D. / Đáp án: A–D / Lời giải:</span>
                    <div class="flex gap-2 shrink-0">
                      <button type="button" id="cancelBulkImportBtn" class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300">Đóng</button>
                      <button type="button" id="applyBulkImportBtn" class="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold">Tách câu tự động</button>
                    </div>
                  </div>
                </div>
                <div id="jsonImportBox" class="hidden p-3 rounded-xl bg-sky-50 dark:bg-slate-800 border border-sky-200 dark:border-slate-700 space-y-2">
                  <label class="block text-xs font-bold text-slate-700 dark:text-slate-200">Dán mã đề đã lưu trước đó để mở lại nhanh:</label>
                  <textarea id="jsonImportTextarea" rows="3" placeholder='{"title":"Đề Toán...","questions":[...]}' class="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono text-[11px]"></textarea>
                  <div class="flex justify-end gap-2">
                    <button type="button" id="cancelJsonImportBtn" class="px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300">Đóng</button>
                    <button type="button" id="applyJsonImportBtn" class="px-3 py-1 rounded-lg bg-sky-600 text-white text-xs font-bold">Mở đề vào khung soạn</button>
                  </div>
                </div>
                ${d.questions.length === 0 ? `<div class="py-10 text-center text-xs text-slate-600 dark:text-slate-300 space-y-1.5"><p>Bài kiểm tra chưa có câu hỏi nào.</p><p>Hãy nhập câu hỏi ở khung bên trái để xem trước.</p></div>` : `
                  <div class="space-y-3 max-h-[520px] overflow-y-auto custom-scroll pr-1">
                    ${d.questions.map((q, idx) => `<div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-800/50 space-y-1.5">
                      <div class="flex items-center justify-between gap-2"><span class="text-[11px] font-mono font-bold text-sky-800 dark:text-sky-300">Câu ${idx + 1} · ${q.type.toUpperCase()} (${q.points}đ)</span><div class="flex gap-2.5"><button type="button" data-edit-draft-q="${idx}" class="edit-draft-q text-xs font-semibold text-sky-800 dark:text-sky-300 hover:underline">Sửa</button><button type="button" data-remove-draft-q="${idx}" class="remove-draft-q text-xs font-semibold text-rose-600 hover:underline">Xóa</button></div></div>
                      <p class="text-xs font-semibold line-clamp-2">${renderRichMathHtml(q.text)}</p>
                      ${q.image ? `<img src="${q.image}" alt="Hình câu hỏi" class="mt-2 mx-auto block max-h-28 rounded-lg border border-slate-200 dark:border-slate-700 bg-white object-contain" />` : ''}
                      ${q.explanationImage ? `<div class="mt-1.5 flex items-center gap-2 p-1.5 rounded-lg bg-sky-50/80 dark:bg-slate-900/70 border border-sky-100 dark:border-slate-700"><img src="${q.explanationImage}" alt="Ảnh lời giải" class="w-10 h-10 rounded object-cover border border-slate-200 dark:border-slate-700 bg-white shrink-0" /><span class="text-[11px] font-semibold text-sky-800 dark:text-sky-300">Có ảnh lời giải chi tiết</span></div>` : ''}
                      ${q.explanationFile ? `<div class="mt-1.5 inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-indigo-50/90 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800 text-[11px] font-semibold text-indigo-800 dark:text-indigo-300 max-w-full truncate"><span>📎</span><span class="truncate">${esc(q.explanationFile.name)}</span></div>` : ''}
                      <div class="text-[11px] text-slate-600 dark:text-slate-300">${esc(q.topic)} · ${esc(q.level)}</div>
                    </div>`).join('')}
                  </div>
                `}
              </aside>
            </div>

            <!-- Teacher's Own Published Exams -->
            <section class="glass-panel rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="font-bold text-sm sm:text-base text-knavy dark:text-white">${state.user && state.user.role === 'admin' ? 'Tất cả bài kiểm tra trên hệ thống' : 'Bài kiểm tra do bạn đã đăng'}</h2>
                <span class="text-xs text-slate-600 dark:text-slate-300">Giáo viên chỉ xóa được bài kiểm tra của chính mình</span>
              </div>
              ${(() => {
                const mine = state.customExams.filter(ex => canDeleteExam(ex));
                if (!mine.length) return '<p class="text-xs text-slate-600 dark:text-slate-300 py-2">Chưa có bài kiểm tra nào được xuất bản.</p>';
                return `<div class="space-y-2">${mine.map(ex => `<div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-1.5 text-[11px]"><span class="px-2 py-0.5 rounded bg-knavy text-white font-bold">${esc(subjectName(ex.subject))}</span><span class="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">${esc(termLabel(ex.term))} · ${esc(subTypeLabel(ex.subType))}</span><span class="text-slate-600 dark:text-slate-300">${ex.questions.length} câu · ${ex.duration} phút</span></div>
                    <div class="font-bold text-sm mt-1">${esc(ex.title)}</div>
                  </div>
                  <div class="flex items-center gap-2">
                    <button type="button" data-my-exam-print="${ex.id}" class="my-exam-print-btn px-3 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 hover:bg-sky-100 text-xs font-bold">In đề (PDF)</button> <button type="button" data-my-exam-multi-print="${ex.id}" title="Trộn ngẫu nhiên 4 mã đề 101–104 kèm bảng đáp án tổng hợp" class="my-exam-multi-print-btn px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-xs font-bold hover:bg-indigo-100">Trộn 4 mã đề</button>
                    <button type="button" data-my-exam-test="${ex.id}" class="my-exam-test-btn px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-xs font-bold">Thi thử</button>
                    <button type="button" data-my-exam-del="${ex.id}" class="my-exam-del-btn px-3 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-kcoral hover:bg-rose-100 text-xs font-bold">Xóa đề</button>
                  </div>
                </div>`).join('')}</div>`;
              })()}
            </section>

            <!-- Teacher Essay Grading Queue -->
            ${buildSchoolOpsSectionHtml()}
            ${buildStudentScoresSectionHtml()}

            <section class="glass-panel rounded-2xl p-5 border border-amber-200/90 dark:border-slate-800 shadow-sm space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 class="font-bold text-sm sm:text-base text-knavy dark:text-white">Chấm bài Tự luận học sinh</h2>
                  <p class="text-xs text-slate-600 dark:text-slate-300 mt-0.5">Giáo viên trực tiếp đọc bài viết tự luận, nhập điểm và nhận xét để cập nhật điểm cuối cùng cho học sinh.</p>
                </div>
                ${(() => {
                  const pendingCnt = state.history.filter(h => h.essayItems && h.essayItems.length > 0 && !h.essayGraded).length;
                  return `<span class="px-3 py-1 rounded-full text-xs font-extrabold ${pendingCnt > 0 ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'}">${pendingCnt > 0 ? `⏳ ${pendingCnt} bài chờ chấm` : '✓ Đã chấm hết'}</span>`;
                })()}
              </div>

              ${(() => {
                const essaySubs = state.history.filter(h => Array.isArray(h.essayItems) && h.essayItems.length > 0);
                if (!essaySubs.length) {
                  return '<p class="text-xs text-slate-500 dark:text-slate-400 py-2">Chưa có bài nộp nào chứa câu hỏi Tự luận.</p>';
                }
                return `<div class="space-y-4">${essaySubs.map(sub => {
                  const subId = esc(sub.id || sub.date);
                  return `<form data-grade-sub="${subId}" class="grade-essay-form p-4 rounded-2xl border ${sub.essayGraded ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/30 dark:bg-slate-900/70' : 'border-amber-200 dark:border-amber-800/80 bg-amber-50/30 dark:bg-slate-900/70'} space-y-3">
                    <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70 dark:border-slate-800">
                      <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-2">
                          <span class="font-bold text-sm text-slate-900 dark:text-white">${esc(sub.userName || 'Học sinh')}</span>
                          <span class="text-[11px] font-bold px-2 py-0.5 rounded-full ${sub.essayGraded ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300' : 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200'}">${sub.essayGraded ? '✓ Đã chấm' : '⏳ Chờ chấm'}</span>
                        </div>
                        <div class="text-xs text-slate-600 dark:text-slate-300 mt-0.5">${esc(sub.title)} · Nộp lúc ${esc(sub.date)} · Trắc nghiệm: <strong>${Number(sub.autoEarned || 0).toFixed(1)}/${Number(sub.autoMax || 0).toFixed(1)}đ</strong></div>
                      </div>
                      <div class="text-right font-mono text-xs font-extrabold text-sky-800 dark:text-sky-300">
                        Tổng: ${Number(sub.totalEarned || 0).toFixed(1)} / ${Number(sub.totalMax || 0).toFixed(1)}đ (Thang 10: ${Number(sub.score10 || 0).toFixed(1)}đ)
                      </div>
                    </div>

                    <div class="space-y-3">
                      ${sub.essayItems.map((ei, eIdx) => `
                        <div class="p-3.5 rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2.5">
                          <div class="text-xs font-bold text-slate-900 dark:text-white">Câu ${ei.qNum || (eIdx + 1)} (Tối đa ${ei.max}đ): <span class="font-medium text-slate-700 dark:text-slate-200">${esc(ei.text)}</span></div>
                          <div class="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-100 whitespace-pre-line leading-relaxed">
                            <div class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-1">Bài viết của học sinh:</div>
                            ${esc(ei.answer || '(Học sinh để trống bài làm)')}
                          </div>
                          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                            <div class="sm:col-span-4">
                              <label class="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">Điểm GV chấm (0 – ${ei.max}đ)</label>
                              <input type="number" required data-essay-score-idx="${eIdx}" step="0.25" min="0" max="${ei.max}" value="${ei.teacherScore !== null && ei.teacherScore !== undefined ? ei.teacherScore : ''}" placeholder="VD: ${ei.max}" class="w-full px-3 py-2 rounded-lg border border-sky-300 dark:border-sky-700 bg-white dark:bg-slate-900 font-mono text-sm font-bold text-sky-900 dark:text-sky-200" />
                            </div>
                            <div class="sm:col-span-8">
                              <label class="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">Nhận xét của Giáo viên</label>
                              <input type="text" data-essay-fb-idx="${eIdx}" value="${esc(ei.teacherFeedback || '')}" placeholder="VD: Lập luận chặt chẽ, trình bày rõ ràng..." class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs" />
                            </div>
                          </div>
                        </div>
                      `).join('')}
                    </div>

                    <div class="flex justify-end">
                      <button type="submit" class="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-sm transition-colors">
                        ${sub.essayGraded ? 'Cập nhật điểm tự luận' : 'Lưu điểm tự luận cho học sinh'}
                      </button>
                    </div>
                  </form>`;
                }).join('')}</div>`;
              })()}
            </section>
          </div>
        `;

        document.getElementById('tTitle').addEventListener('input', e => { d.title = e.target.value; saveTeacherDraft(); });
        document.getElementById('tGrade').addEventListener('change', e => {
          d.grade = e.target.value;
          const allowed = getTermsForGrade(d.grade);
          if (!allowed.some(t => t.id === d.term)) {
            d.term = allowed[0].id;
            d.subType = SUB_CATS[d.term][1].id;
          }
          const allowedSubjsAfter = getSubjectsForTerm(d.term, d.grade, false);
          if (!allowedSubjsAfter.some(s => s.id === d.subject)) d.subject = allowedSubjsAfter[0].id;
          saveTeacherDraft();
          renderTeacherStudio(root);
        });
        document.getElementById('tSubject').addEventListener('change', e => {
          d.subject = e.target.value;
          const bp = getExamBlueprint(d.term, d.subject);
          if (!bp.allowedTypes.includes(d.currentQType)) d.currentQType = bp.allowedTypes[0];
          if (d.questions.length === 0) d.duration = getDefaultExamDuration(d.term, d.subject);
          saveTeacherDraft();
          renderTeacherStudio(root);
        });
        document.getElementById('tTerm').addEventListener('change', e => {
          d.term = e.target.value;
          d.subType = SUB_CATS[d.term][1].id;
          const bp = getExamBlueprint(d.term, d.subject);
          if (!bp.allowedTypes.includes(d.currentQType)) d.currentQType = bp.allowedTypes[0];
          if (d.questions.length === 0) d.duration = getDefaultExamDuration(d.term, d.subject);
          saveTeacherDraft();
          renderTeacherStudio(root);
        });
        document.getElementById('tSubType').addEventListener('change', e => { d.subType = e.target.value; saveTeacherDraft(); });
        document.getElementById('tDuration').addEventListener('input', e => { d.duration = Math.max(5, Number(e.target.value) || 45); saveTeacherDraft(); });

        let activeMathField = document.getElementById('qTextInput');
        const trackFields = ['#qTextInput', '#qExplainInput', '#shortCorrectInput', '.mcq-opt-input', '.tf-st-input'];
        root.querySelectorAll(trackFields.join(',')).forEach(inp => {
          inp.addEventListener('focus', () => { activeMathField = inp; });
        });
        const updateMathLivePreview = () => {
          const qt = document.getElementById('qTextInput');
          const wrap = document.getElementById('qMathLivePreviewWrap');
          const box = document.getElementById('qMathLivePreview');
          if (!qt || !wrap || !box) return;
          const val = qt.value || '';
          if (val.includes('$') || val.includes('\\(') || val.includes('\\[')) {
            wrap.classList.remove('hidden');
            box.textContent = val;
            renderMathInContainer(box);
          } else {
            wrap.classList.add('hidden');
          }
        };
        const qtEl = document.getElementById('qTextInput');
        if (qtEl) { qtEl.addEventListener('input', updateMathLivePreview); updateMathLivePreview(); }

        const insertMathSym = (sym) => {
          const target = activeMathField && document.body.contains(activeMathField) ? activeMathField : document.getElementById('qTextInput');
          if (!target) return;
          const start = target.selectionStart ?? target.value.length;
          const end = target.selectionEnd ?? target.value.length;
          target.value = target.value.slice(0, start) + sym + target.value.slice(end);
          target.focus();
          target.selectionStart = target.selectionEnd = start + sym.length;
          target.dispatchEvent(new Event('input', { bubbles: true }));
          updateMathLivePreview();
        };
        const bindMathSymButtons = () => {
          root.querySelectorAll('.math-sym-btn').forEach(btn => {
            btn.addEventListener('click', () => insertMathSym(btn.dataset.sym || ''));
          });
        };
        bindMathSymButtons();
        root.querySelectorAll('.math-pack-tab').forEach(tabBtn => {
          tabBtn.addEventListener('click', () => {
            const packKey = tabBtn.dataset.mathPack;
            const pack = SUBJECT_SYMBOL_PACKS[packKey];
            if (!pack) return;
            root.querySelectorAll('.math-pack-tab').forEach(b => {
              b.className = b === tabBtn
                ? 'math-pack-tab px-2 py-0.5 rounded-lg text-[11px] font-bold transition-colors bg-sky-600 text-white'
                : 'math-pack-tab px-2 py-0.5 rounded-lg text-[11px] font-bold transition-colors bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-sky-400';
            });
            const container = document.getElementById('mathPackButtons');
            if (container) {
              container.innerHTML = pack.items.map(it => `<button type="button" data-sym="${esc(it.v)}" title="${esc(it.tip)}" class="math-sym-btn px-2 py-1 rounded-lg bg-white dark:bg-slate-900 hover:bg-sky-100 dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700 font-mono text-xs font-bold text-knavy dark:text-ksky transition-colors">${esc(it.t)}</button>`).join('');
              bindMathSymButtons();
            }
          });
        });

        const qImgInp = document.getElementById('qImageFileInput');
        if (qImgInp) {
          qImgInp.addEventListener('change', e => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            const curText = document.getElementById('qTextInput').value;
            compressImageFile(file, (dataUrl) => {
              d.currentQImage = dataUrl;
              saveTeacherDraft();
              showToast('Đã đính kèm hình ảnh vào câu hỏi!', 'success');
              renderTeacherStudio(root);
              document.getElementById('qTextInput').value = curText;
            });
          });
        }
        const rmImgBtn = document.getElementById('removeQImageBtn');
        if (rmImgBtn) {
          rmImgBtn.addEventListener('click', () => {
            const curText = document.getElementById('qTextInput').value;
            d.currentQImage = '';
            saveTeacherDraft();
            renderTeacherStudio(root);
            document.getElementById('qTextInput').value = curText;
          });
        }
        const qTaPaste = document.getElementById('qTextInput');
        if (qTaPaste) {
          qTaPaste.addEventListener('paste', e => {
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (let i = 0; i < items.length; i++) {
              if (items[i].type.indexOf('image') !== -1) {
                e.preventDefault();
                const file = items[i].getAsFile();
                const curText = qTaPaste.value;
                compressImageFile(file, (dataUrl) => {
                  d.currentQImage = dataUrl;
                  saveTeacherDraft();
                  showToast('Đã dán hình ảnh từ bộ nhớ tạm!', 'success');
                  renderTeacherStudio(root);
                  document.getElementById('qTextInput').value = curText;
                });
                break;
              }
            }
          });
        }

        const snapshotTeacherQForm = () => {
          const snap = {
            text: document.getElementById('qTextInput')?.value || '',
            topic: document.getElementById('qTopicInput')?.value || '',
            level: document.getElementById('qLevelInput')?.value || 'Nhận biết',
            explain: document.getElementById('qExplainInput')?.value || '',
            mcqOpts: [0, 1, 2, 3].map(i => document.getElementById(`mcqOpt${i}`)?.value || ''),
            mcqCorrect: document.getElementById('mcqCorrect')?.value || '0',
            tfTexts: [0, 1, 2, 3].map(i => document.getElementById(`tfText${i}`)?.value || ''),
            tfVals: [0, 1, 2, 3].map(i => document.getElementById(`tfVal${i}`)?.value || 'true'),
            shortAns: document.getElementById('shortCorrectInput')?.value || '',
            qPts: document.getElementById('qPointsInput')?.value || ''
          };
          return snap;
        };
        const restoreTeacherQForm = (snap) => {
          if (!snap) return;
          if (document.getElementById('qTextInput')) document.getElementById('qTextInput').value = snap.text;
          if (document.getElementById('qTopicInput')) document.getElementById('qTopicInput').value = snap.topic;
          if (document.getElementById('qLevelInput')) document.getElementById('qLevelInput').value = snap.level;
          if (document.getElementById('qExplainInput')) document.getElementById('qExplainInput').value = snap.explain;
          [0, 1, 2, 3].forEach(i => {
            if (document.getElementById(`mcqOpt${i}`)) document.getElementById(`mcqOpt${i}`).value = snap.mcqOpts[i];
            if (document.getElementById(`tfText${i}`)) document.getElementById(`tfText${i}`).value = snap.tfTexts[i];
            if (document.getElementById(`tfVal${i}`)) document.getElementById(`tfVal${i}`).value = snap.tfVals[i];
          });
          if (document.getElementById('mcqCorrect')) document.getElementById('mcqCorrect').value = snap.mcqCorrect;
          if (document.getElementById('shortCorrectInput')) document.getElementById('shortCorrectInput').value = snap.shortAns;
          if (document.getElementById('qPointsInput') && snap.qPts) document.getElementById('qPointsInput').value = snap.qPts;
        };

        const qExpImgInp = document.getElementById('qExplainImageFileInput');
        if (qExpImgInp) {
          qExpImgInp.addEventListener('change', e => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            const snap = snapshotTeacherQForm();
            compressImageFile(file, (dataUrl) => {
              d.currentQExplainImage = dataUrl;
              saveTeacherDraft();
              showToast('Đã đính kèm ảnh lời giải chi tiết!', 'success');
              renderTeacherStudio(root);
              restoreTeacherQForm(snap);
            });
          });
        }
        const rmExpImgBtn = document.getElementById('removeQExplainImageBtn');
        if (rmExpImgBtn) {
          rmExpImgBtn.addEventListener('click', () => {
            const snap = snapshotTeacherQForm();
            d.currentQExplainImage = '';
            saveTeacherDraft();
            renderTeacherStudio(root);
            restoreTeacherQForm(snap);
          });
        }
        const qExpFileInp = document.getElementById('qExplainFileInput');
        if (qExpFileInp) {
          qExpFileInp.addEventListener('change', e => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            if (file.size > 2 * 1024 * 1024) {
              showToast('File lời giải vượt quá 2MB. Vui lòng chọn file gọn hơn (PDF/Word/TXT ≤ 2MB).', 'warn');
              e.target.value = '';
              return;
            }
            const snap = snapshotTeacherQForm();
            const reader = new FileReader();
            reader.onload = () => {
              d.currentQExplainFile = {
                name: file.name,
                size: file.size,
                type: file.type || 'application/octet-stream',
                dataUrl: reader.result
              };
              saveTeacherDraft();
              showToast(`Đã đính kèm file "${file.name}" vào lời giải!`, 'success');
              renderTeacherStudio(root);
              restoreTeacherQForm(snap);
            };
            reader.readAsDataURL(file);
          });
        }
        const rmExpFileBtn = document.getElementById('removeQExplainFileBtn');
        if (rmExpFileBtn) {
          rmExpFileBtn.addEventListener('click', () => {
            const snap = snapshotTeacherQForm();
            d.currentQExplainFile = null;
            saveTeacherDraft();
            renderTeacherStudio(root);
            restoreTeacherQForm(snap);
          });
        }
        const qExpTaPaste = document.getElementById('qExplainInput');
        if (qExpTaPaste) {
          qExpTaPaste.addEventListener('paste', e => {
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (let i = 0; i < items.length; i++) {
              if (items[i].type.indexOf('image') !== -1) {
                e.preventDefault();
                const file = items[i].getAsFile();
                const snap = snapshotTeacherQForm();
                compressImageFile(file, (dataUrl) => {
                  d.currentQExplainImage = dataUrl;
                  saveTeacherDraft();
                  showToast('Đã dán ảnh lời giải từ bộ nhớ tạm!', 'success');
                  renderTeacherStudio(root);
                  restoreTeacherQForm(snap);
                });
                break;
              }
            }
          });
        }

        root.querySelectorAll('.qtype-pill').forEach(btn => btn.addEventListener('click', () => {
          const cur = document.getElementById('qTextInput').value;
          d.currentQType = btn.dataset.qtype;
          renderTeacherStudio(root);
          document.getElementById('qTextInput').value = cur;
        }));

        document.getElementById('addQuestionToDraftBtn').addEventListener('click', () => {
          const text = document.getElementById('qTextInput').value.trim();
          if (!text) { showToast('Vui lòng nhập nội dung câu hỏi trước!', 'warn'); return; }
          const topic = document.getElementById('qTopicInput').value.trim() || 'Tổng hợp';
          const level = document.getElementById('qLevelInput').value;
          const explanation = document.getElementById('qExplainInput').value.trim() || 'Lời giải do giáo viên biên soạn.';
          const qObj = { id: 'custom-q-' + Date.now() + '-' + Math.floor(Math.random() * 1000), type: d.currentQType, topic, level, text, image: d.currentQImage || '', explanationImage: d.currentQExplainImage || '', explanationFile: d.currentQExplainFile || null, hint: 'Vận dụng kiến thức trọng tâm chuyên đề ' + topic + '.', explanation };

          const rawPtsVal = parseFloat(document.getElementById('qPointsInput')?.value);
          if (!Number.isFinite(rawPtsVal) || rawPtsVal <= 0) {
            showToast('Vui lòng nhập số điểm cho câu hỏi (VD: 0.25, 0.5, 1, 6...)!', 'warn');
            const pEl = document.getElementById('qPointsInput');
            if (pEl) pEl.focus();
            return;
          }
          const creatorPts = Math.round(rawPtsVal * 100) / 100;
          if (d.currentQType === 'mcq') {
            const opts = [0, 1, 2, 3].map(i => document.getElementById(`mcqOpt${i}`).value.trim());
            if (opts.some(o => !o)) { showToast('Hãy điền đủ cả 4 phương án A, B, C, D.', 'warn'); return; }
            qObj.options = opts;
            qObj.answer = Number(document.getElementById('mcqCorrect').value);
            qObj.points = creatorPts;
          } else if (d.currentQType === 'multi') {
            const opts = [0, 1, 2, 3].map(i => document.getElementById(`multiOpt${i}`).value.trim());
            if (opts.some(o => !o)) { showToast('Hãy điền đủ cả 4 phương án A, B, C, D.', 'warn'); return; }
            const ansArr = [0, 1, 2, 3].filter(i => document.getElementById(`multiChk${i}`)?.checked);
            if (ansArr.length < 2) { showToast('Câu hỏi nhiều đáp án (H-SCA) cần chọn ít nhất 2 phương án đúng.', 'warn'); return; }
            qObj.options = opts;
            qObj.answers = ansArr;
            qObj.points = creatorPts;
          } else if (d.currentQType === 'match') {
            const pairs = [0, 1, 2, 3].map(i => ({
              left: document.getElementById(`matchLeft${i}`).value.trim(),
              right: document.getElementById(`matchRight${i}`).value.trim(),
              answer: document.getElementById(`matchAns${i}`).value
            }));
            if (pairs.some(p => !p.left || !p.right)) { showToast('Hãy điền đủ cả 4 ý Cột I và 4 phương án Cột II.', 'warn'); return; }
            qObj.pairs = pairs;
            qObj.rightOptions = pairs.map(p => p.right);
            qObj.points = creatorPts;
          } else if (d.currentQType === 'tf') {
            const stmts = [0, 1, 2, 3].map(i => ({ text: document.getElementById(`tfText${i}`).value.trim(), answer: document.getElementById(`tfVal${i}`).value === 'true' }));
            if (stmts.some(s => !s.text)) { showToast('Hãy điền đủ cả 4 ý a, b, c, d.', 'warn'); return; }
            qObj.statements = stmts;
            qObj.points = creatorPts;
          } else if (d.currentQType === 'short') {
            const ans = document.getElementById('shortCorrectInput').value.trim();
            if (!ans) { showToast('Vui lòng nhập đáp số chuẩn.', 'warn'); return; }
            qObj.answer = ans;
            qObj.points = creatorPts;
          } else if (d.currentQType === 'essay') {
            qObj.points = creatorPts;
          }
          if (d.editingIdx !== null && d.questions[d.editingIdx]) {
            d.questions[d.editingIdx] = qObj;
            showToast(`Đã cập nhật Câu ${d.editingIdx + 1}!`, 'success');
            d.editingIdx = null;
          } else {
            d.questions.push(qObj);
            showToast(`Đã thêm Câu ${d.questions.length} vào đề!`, 'success');
          }
          d.currentQImage = '';
          d.currentQExplainImage = '';
          d.currentQExplainFile = null;
          saveTeacherDraft();
          renderTeacherStudio(root);
        });

        const cancelEditBtn = document.getElementById('cancelEditQBtn');
        if (cancelEditBtn) cancelEditBtn.addEventListener('click', () => { d.editingIdx = null; d.currentQImage = ''; d.currentQExplainImage = ''; d.currentQExplainFile = null; renderTeacherStudio(root); });
        root.querySelectorAll('.remove-draft-q').forEach(btn => btn.addEventListener('click', () => {
          const rIdx = Number(btn.dataset.removeDraftQ);
          d.questions.splice(rIdx, 1);
          if (d.editingIdx === rIdx) d.editingIdx = null;
          else if (d.editingIdx !== null && rIdx < d.editingIdx) d.editingIdx--;
          saveTeacherDraft();
          renderTeacherStudio(root);
        }));
        root.querySelectorAll('.edit-draft-q').forEach(btn => btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.editDraftQ);
          const q = d.questions[idx];
          if (!q) return;
          d.editingIdx = idx;
          d.currentQType = q.type;
          d.currentQImage = q.image || '';
          d.currentQExplainImage = q.explanationImage || '';
          d.currentQExplainFile = q.explanationFile || null;
          renderTeacherStudio(root);
          document.getElementById('qTextInput').value = q.text || '';
          document.getElementById('qTopicInput').value = q.topic || '';
          document.getElementById('qLevelInput').value = q.level || 'Nhận biết';
          if (document.getElementById('qPointsInput')) document.getElementById('qPointsInput').value = String(q.points ?? getQuestionDefaultPoints(d.term, d.subject, q.type));
          document.getElementById('qExplainInput').value = q.explanation || '';
          if (q.type === 'mcq' && q.options) {
            q.options.forEach((o, i) => { const el = document.getElementById(`mcqOpt${i}`); if (el) el.value = o; });
            const cEl = document.getElementById('mcqCorrect'); if (cEl) cEl.value = String(q.answer ?? 0);
          } else if (q.type === 'tf' && q.statements) {
            q.statements.forEach((s, i) => {
              const tEl = document.getElementById(`tfText${i}`); if (tEl) tEl.value = s.text;
              const vEl = document.getElementById(`tfVal${i}`); if (vEl) vEl.value = String(s.answer);
            });
          } else if (q.type === 'multi' && q.options) {
            q.options.forEach((o, i) => {
              const el = document.getElementById(`multiOpt${i}`); if (el) el.value = o;
              const chk = document.getElementById(`multiChk${i}`); if (chk) chk.checked = (q.answers || []).includes(i);
            });
          } else if (q.type === 'match' && q.pairs) {
            q.pairs.forEach((p, i) => {
              const lEl = document.getElementById(`matchLeft${i}`); if (lEl) lEl.value = p.left || '';
              const rEl = document.getElementById(`matchRight${i}`); if (rEl) rEl.value = p.right || '';
              const aEl = document.getElementById(`matchAns${i}`); if (aEl) aEl.value = p.answer || 'A';
            });
          } else if (q.type === 'short') {
            const sEl = document.getElementById('shortCorrectInput'); if (sEl) sEl.value = q.answer || '';
          }
          showToast('Đã nạp câu hỏi vào khung soạn để chỉnh sửa.', 'info');
        }));
        document.getElementById('openBulkImportBtn').addEventListener('click', () => {
          document.getElementById('bulkImportBox').classList.toggle('hidden');
        });
        document.getElementById('cancelBulkImportBtn').addEventListener('click', () => {
          document.getElementById('bulkImportBox').classList.add('hidden');
        });
        document.getElementById('fillBulkSampleBtn').addEventListener('click', () => {
          document.getElementById('bulkImportTextarea').value =
            "Câu 1: Đạo hàm của hàm số y = x³ là?\nA. 3x²\nB. x²\nC. 3x\nD. 2x²\nĐáp án: A\nChuyên đề: Đạo hàm\nLời giải: Áp dụng công thức (xⁿ)' = n·xⁿ⁻¹.\n\nCâu 2: Giá trị của log₂(16) bằng bao nhiêu?\nA. 2\nB. 3\nC. 4\nD. 8\nĐáp án: C\nChuyên đề: Lôgarit\nLời giải: Vì 2⁴ = 16 nên log₂(16) = 4.";
        });
        document.getElementById('applyBulkImportBtn').addEventListener('click', () => {
          const raw = (document.getElementById('bulkImportTextarea').value || '').trim();
          if (!raw) { showToast('Hãy dán nội dung đề cần tách vào ô trên.', 'warn'); return; }
          const blocks = raw.split(/(?=^\s*Câu\s*\d+\s*[:.\-])/gim).map(b => b.trim()).filter(Boolean);
          const parsedQs = [];
          const letterMap = { A: 0, B: 1, C: 2, D: 3 };
          blocks.forEach((blk, bIdx) => {
            const lines = blk.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
            if (lines.length < 5) return;
            const stemLines = [];
            const opts = ['', '', '', ''];
            let ansIdx = 0;
            let topic = 'Tổng hợp';
            let explanation = 'Lời giải do giáo viên biên soạn.';
            let inOpts = false;
            lines.forEach(line => {
              const cleanFirst = line.replace(/^Câu\s*\d+\s*[:.\-]\s*/i, '');
              const optMatch = line.match(/^(\*?)\s*([A-D])[\.)\:]\s*(.+)$/i);
              const ansMatch = line.match(/^(?:Đáp án|Dap an|ĐA|Answer)\s*[:\-]\s*([A-D])/i);
              const topicMatch = line.match(/^(?:Chuyên đề|Chuyen de)\s*[:\-]\s*(.+)$/i);
              const expMatch = line.match(/^(?:Lời giải|Loi giai|Hướng dẫn|HD)\s*[:\-]\s*(.+)$/i);
              if (optMatch) {
                inOpts = true;
                const idx = letterMap[optMatch[2].toUpperCase()];
                opts[idx] = optMatch[3].trim();
                if (optMatch[1] === '*') ansIdx = idx;
              } else if (ansMatch) {
                ansIdx = letterMap[ansMatch[1].toUpperCase()];
              } else if (topicMatch) {
                topic = topicMatch[1].trim();
              } else if (expMatch) {
                explanation = expMatch[1].trim();
              } else if (!inOpts) {
                stemLines.push(stemLines.length === 0 ? cleanFirst : line);
              }
            });
            const stem = stemLines.join('\n').trim();
            if (stem && opts.every(o => o.length > 0)) {
              parsedQs.push({
                id: 'bulk-q-' + Date.now() + '-' + bIdx + '-' + Math.floor(Math.random() * 1000),
                type: 'mcq',
                topic,
                level: 'Thông hiểu',
                text: stem,
                image: '',
                options: opts,
                answer: ansIdx,
                points: 0.25,
                hint: 'Vận dụng kiến thức trọng tâm chuyên đề ' + topic + '.',
                explanation
              });
            }
          });
          if (!parsedQs.length) {
            showToast('Chưa tách được câu hợp lệ. Kiểm tra lại định dạng Câu 1: / A. B. C. D.', 'error');
            return;
          }
          d.questions.push(...parsedQs);
          saveTeacherDraft();
          showToast(`Đã tách tự động và thêm ${parsedQs.length} câu hỏi vào đề!`, 'success');
          renderTeacherStudio(root);
        });
        document.getElementById('importDraftJsonBtn').addEventListener('click', () => {
          document.getElementById('jsonImportBox').classList.toggle('hidden');
        });
        document.getElementById('cancelJsonImportBtn').addEventListener('click', () => {
          document.getElementById('jsonImportBox').classList.add('hidden');
        });
        document.getElementById('applyJsonImportBtn').addEventListener('click', () => {
          try {
            const parsed = JSON.parse(document.getElementById('jsonImportTextarea').value);
            if (!Array.isArray(parsed.questions)) throw new Error('Thiếu mảng questions');
            d.title = parsed.title || d.title;
            d.grade = parsed.grade ? String(parsed.grade) : d.grade;
            d.subject = parsed.subject || d.subject;
            d.term = parsed.term || d.term;
            d.subType = parsed.subType || d.subType;
            d.duration = Number(parsed.duration) || d.duration;
            d.questions = parsed.questions;
            saveTeacherDraft();
            showToast(`Đã nạp thành công ${d.questions.length} câu hỏi từ JSON!`, 'success');
            renderTeacherStudio(root);
          } catch (err) {
            showToast('Chuỗi JSON chưa hợp lệ. Hãy kiểm tra lại định dạng.', 'error');
          }
        });
        const docxInp = document.getElementById('docxDropInput');
        if (docxInp) {
          docxInp.addEventListener('change', async (e) => {
            const f = e.target.files && e.target.files[0];
            if (!f) return;
            showToast(`Đang đọc tệp Word "${f.name}"...`, 'info');
            const parsed = await parseDocxFileToQuestions(f);
            e.target.value = '';
            if (!parsed.length) {
              showToast('Không tách được câu hỏi từ file .docx này. Hãy đảm bảo câu bắt đầu bằng "Câu 1. ...".', 'warn');
              return;
            }
            d.questions.push(...parsed);
            if (!d.title) d.title = f.name.replace(/\.docx$/i, '');
            saveTeacherDraft();
            const imgCnt = parsed.filter(q => q.image).length;
            showToast(`Đã nhập ${parsed.length} câu hỏi (${imgCnt} ảnh nhúng) trực tiếp từ "${f.name}"!`, 'success');
            renderTeacherStudio(root);
          });
        }
        const mtxBtn = document.getElementById('btnGenerateMatrixExam');
        if (mtxBtn) {
          mtxBtn.addEventListener('click', async () => {
            mtxBtn.disabled = true;
            mtxBtn.textContent = 'Đang bốc đề từ ngân hàng...';
            const subj = document.getElementById('mtxSubjectSel')?.value || 'tin';
            const picked = await generateExamFromMatrix({
              subject: subj,
              nBiet: document.getElementById('mtxBietInp')?.value,
              nHieu: document.getElementById('mtxHieuInp')?.value,
              nVanDung: document.getElementById('mtxVdInp')?.value,
              nTf: document.getElementById('mtxTfInp')?.value,
              nShort: document.getElementById('mtxShortInp')?.value
            });
            if (!picked.length) {
              showToast('Ngân hàng môn này chưa có đủ câu hỏi để sinh đề.', 'warn');
              renderTeacherStudio(root);
              return;
            }
            d.questions = picked;
            if (subj !== 'all') d.subject = subj;
            d.title = `Đề kiểm tra tổng hợp (${picked.length} câu – Sinh theo Ma trận)`;
            saveTeacherDraft();
            showToast(`Đã sinh đề mới gồm ${picked.length} câu hỏi không trùng lặp theo Ma trận!`, 'success');
            renderTeacherStudio(root);
          });
        }
        const btnLoadSample = document.getElementById('btnLoadBulkSample');
        if (btnLoadSample) {
          btnLoadSample.addEventListener('click', () => {
            const ta = document.getElementById('bulkExamTextInput');
            if (ta) {
              ta.value = `PHẦN I\nCâu 1. Giá trị của $\\int_0^1 2x\\,dx$ bằng bao nhiêu?\n*A. 1\nB. 2\nC. 0\nD. 4\nLời giải: Nguyên hàm của $2x$ là $x^2$, thế cận từ 0 đến 1 được $1^2 - 0^2 = 1$.\nPHẦN II\nCâu 1. Xét các phát biểu về Hóa học và Toán học:\na) Công thức của axit sunfuric là $\\ce{H2SO4}$. (Đ)\nb) Số $\\pi$ là số hữu tỉ. (S)\nc) Phương trình $x^2 - 4 = 0$ có hai nghiệm phân biệt. (Đ)\nd) Nước sôi ở $50^\\circ\\text{C}$ tại áp suất chuẩn. (S)\nPHẦN III\nCâu 1. Tính giá trị của biểu thức $A = \\sqrt{16} + 3^2$.\nĐáp án: 13`;
            }
          });
        }
        const btnRunBulk = document.getElementById('btnRunBulkImport');
        if (btnRunBulk) {
          btnRunBulk.addEventListener('click', () => {
            const ta = document.getElementById('bulkExamTextInput');
            const parsed = parseBulkExamText(ta ? ta.value : '');
            if (!parsed.length) {
              showToast('Chưa nhận diện được câu hỏi nào. Hãy kiểm tra định dạng "Câu 1. ..." và các phương án A. B. C. D.', 'warn');
              return;
            }
            d.questions.push(...parsed);
            saveTeacherDraft();
            const cMcq = parsed.filter(q => q.type === 'mcq').length;
            const cTf = parsed.filter(q => q.type === 'tf').length;
            const cSh = parsed.filter(q => q.type === 'short').length;
            showToast(`Đã nạp thành công ${parsed.length} câu (${cMcq} TN · ${cTf} Đ/S · ${cSh} TLN)!`, 'success');
            renderTeacherStudio(root);
          });
        }
        const printDraftBtn = document.getElementById('printDraftExamBtn');
        if (printDraftBtn) printDraftBtn.addEventListener('click', () => {
          printExamSheet({
            id: 'draft-' + Date.now(),
            title: d.title || 'Đề kiểm tra DKSCHOOL',
            subject: d.subject,
            grade: d.grade,
            term: d.term,
            duration: d.duration,
            author: state.user ? state.user.name : 'DKSCHOOL',
            questions: d.questions
          });
        });
        document.getElementById('shuffleDraftBtn').addEventListener('click', () => {
          if (d.questions.length < 2) { showToast('Cần ít nhất 2 câu hỏi để trộn đề.', 'warn'); return; }
          for (let i = d.questions.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [d.questions[i], d.questions[j]] = [d.questions[j], d.questions[i]]; }
          d.editingIdx = null;
          saveTeacherDraft();
          showToast('Đã trộn ngẫu nhiên thứ tự câu hỏi!', 'info');
          renderTeacherStudio(root);
        });
        document.getElementById('exportDraftJsonBtn').addEventListener('click', () => {
          copyText(JSON.stringify({ title: d.title, grade: d.grade, subject: d.subject, term: d.term, subType: d.subType, duration: d.duration, questions: d.questions }, null, 2));
          showToast('Đã sao chép dữ liệu đề thi dạng JSON!', 'success');
        });
        document.getElementById('publishExamBtn').addEventListener('click', () => {
          const title = (document.getElementById('tTitle').value || '').trim();
          if (!title) { showToast('Hãy đặt tên đề thi trước khi xuất bản.', 'warn'); return; }
          if (!d.questions.length) { showToast('Đề thi cần ít nhất 1 câu hỏi.', 'warn'); return; }
          const newExam = { id: 'gv-exam-' + Date.now(), title, subject: d.subject, grade: d.grade, term: d.term, subType: d.subType, duration: d.duration, author: state.user ? state.user.name : 'Giáo viên', authorId: state.user ? state.user.id : 'unknown', isCustom: true, questions: [...d.questions] };
          state.customExams.unshift(newExam);
          safeSet(STORAGE_KEYS.CUSTOM_EXAMS, state.customExams);
          syncCloudExamSave(newExam);
          state.teacherDraft.title = '';
          state.teacherDraft.questions = [];
          state.teacherDraft.editingIdx = null;
          saveTeacherDraft();
          showToast('Xuất bản đề thành công!', 'success');
          renderTeacherStudio(root);
          openConfirm('Xuất bản đề thành công!', `Đề "${newExam.title}" đã sẵn sàng trên Kho đề thi. Bạn có muốn thi thử ngay không?`, () => startExam(newExam, 'exam'));
        });

        root.querySelectorAll('.my-exam-test-btn').forEach(btn => btn.addEventListener('click', () => startExam(btn.dataset.myExamTest, 'exam')));
        root.querySelectorAll('.my-exam-del-btn').forEach(btn => btn.addEventListener('click', () => deleteExamById(btn.dataset.myExamDel)));
        root.querySelectorAll('.my-exam-print-btn').forEach(btn => btn.addEventListener('click', () => printExamSheet(btn.dataset.myExamPrint)));
        root.querySelectorAll('.my-exam-multi-print-btn').forEach(btn => btn.addEventListener('click', () => printMultiCodeExamSheets(btn.dataset.myExamMultiPrint, 4)));

        root.querySelectorAll('.grade-essay-form').forEach(form => form.addEventListener('submit', e => {
          e.preventDefault();
          const subId = form.dataset.gradeSub;
          const sub = state.history.find(h => String(h.id || h.date) === subId);
          if (!sub || !Array.isArray(sub.essayItems)) return;
          let essayEarned = 0;
          sub.essayItems.forEach((ei, idx) => {
            const scInp = form.querySelector(`[data-essay-score-idx="${idx}"]`);
            const fbInp = form.querySelector(`[data-essay-fb-idx="${idx}"]`);
            const val = Math.max(0, Math.min(Number(ei.max) || 10, Number(scInp?.value) || 0));
            ei.teacherScore = Math.round(val * 100) / 100;
            ei.teacherFeedback = (fbInp?.value || '').trim();
            essayEarned += ei.teacherScore;
          });
          const bp = getExamBlueprint(sub.term || 'thpt', sub.subject || 'toan');
          const penaltyRate = Number(sub.penaltyRate) || 0;
          const rawCombined = (Number(sub.autoEarned) || 0) + essayEarned;
          const finalTotal = penaltyRate === 1 ? 0 : (penaltyRate === 0.5 ? Math.round(rawCombined * 0.5 * 10) / 10 : Math.round(rawCombined * 10) / 10);
          const tMax = Number(sub.totalMax) || 10;
          sub.totalEarned = finalTotal;
          sub.score10 = tMax > 0 ? Math.round((finalTotal / tMax) * 10 * 10) / 10 : 0;
          sub.scaledScore = tMax > 0 ? (bp.decimals === 0 ? Math.round((finalTotal / tMax) * bp.scaleMax) : Math.round((finalTotal / tMax) * bp.scaleMax * 10) / 10) : 0;
          sub.essayGraded = true;
          sub.hasEssayPending = false;
          saveSubmissionToCloud(sub);
          if (state.lastResult && state.lastResult.submissionId === sub.id) {
            state.lastResult.totalEarned = sub.totalEarned;
            state.lastResult.score10 = sub.score10;
            state.lastResult.scaledScore = sub.scaledScore;
            state.lastResult.essayGraded = true;
            state.lastResult.hasEssayPending = false;
          }
          safeSet(STORAGE_KEYS.HISTORY, state.history.slice(0, 50));
          syncCloudPersonalProgress();
          showToast(`Đã lưu điểm tự luận cho ${sub.userName || 'học sinh'} — Tổng: ${sub.totalEarned.toFixed(1)}/${tMax.toFixed(1)}đ!`, 'success');
          renderTeacherStudio(root);
        }));
      }

      function renderTeacherAnswerBuilder(type, term = 'thpt', subject = 'toan') {
        if (type === 'mcq') {
          return `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">${['A', 'B', 'C', 'D'].map((l, i) => `<input type="text" id="mcqOpt${i}" placeholder="Phương án ${l}..." class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs" />`).join('')}</div><div class="flex items-center gap-3 pt-1"><label class="text-xs font-bold">Đáp án đúng:</label><select id="mcqCorrect" class="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-bold"><option value="0">A</option><option value="1">B</option><option value="2">C</option><option value="3">D</option></select></div>`;
        }
        if (type === 'multi') {
          return `<div class="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">Trắc nghiệm nhiều phương án đúng — Tích chọn tất cả đáp án đúng (≥ 2 ý):</div>
            <div class="space-y-2">${['A', 'B', 'C', 'D'].map((l, i) => `<div class="flex items-center gap-2"><label class="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 text-xs font-extrabold text-indigo-700 dark:text-indigo-300 cursor-pointer shrink-0"><input type="checkbox" id="multiChk${i}" class="rounded text-indigo-600" /><span>${l}</span></label><input type="text" id="multiOpt${i}" placeholder="Nội dung phương án ${l}..." class="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs" /></div>`).join('')}</div>`;
        }
        if (type === 'match') {
          return `<div class="text-[11px] font-semibold text-sky-800 dark:text-sky-300">Ghép hợp 4 cặp (nối 4 ý Cột I với 4 phương án Cột II — dạng chuẩn V-SAT):</div>
            <div class="space-y-2">${['A', 'B', 'C', 'D'].map((l, i) => `<div class="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
              <input type="text" id="matchLeft${i}" placeholder="Cột I — Ý ${i + 1}..." class="sm:col-span-5 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs" />
              <input type="text" id="matchRight${i}" placeholder="Cột II — Phương án ${l}..." class="sm:col-span-5 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs" />
              <select id="matchAns${i}" class="sm:col-span-2 px-2 py-2 rounded-lg border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-slate-900 text-xs font-bold text-sky-900 dark:text-sky-200"><option value="A"${i===0?' selected':''}>${i+1} → A</option><option value="B"${i===1?' selected':''}>${i+1} → B</option><option value="C"${i===2?' selected':''}>${i+1} → C</option><option value="D"${i===3?' selected':''}>${i+1} → D</option></select>
            </div>`).join('')}</div>`;
        }
        if (type === 'tf') {
          return `<div class="text-[11px] text-slate-600 dark:text-slate-300">Nhập 4 mệnh đề a, b, c, d và chọn đáp án Đúng/Sai (điểm tính lũy tiến theo tổng điểm câu bạn nhập bên dưới):</div><div class="space-y-2">${['a', 'b', 'c', 'd'].map((l, i) => `<div class="flex gap-2"><input type="text" id="tfText${i}" placeholder="Nội dung ý ${l})..." class="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs" /><select id="tfVal${i}" class="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-bold"><option value="true">Đúng</option><option value="false">Sai</option></select></div>`).join('')}</div>`;
        }
        if (type === 'short') {
          return `<div class="max-w-sm"><label class="block text-xs font-semibold mb-1">Đáp số chuẩn:</label><input type="text" id="shortCorrectInput" maxlength="10" placeholder="VD: 12 hoặc 0,47" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono text-sm font-bold" /></div>`;
        }
        return `<div class="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 rounded-xl font-medium leading-relaxed">Phần <strong>Tự luận</strong> sẽ chuyển thẳng vào mục <strong>Chấm bài Tự luận học sinh</strong> để Giáo viên trực tiếp đọc bài, cho điểm và nhận xét. Hãy nhập điểm tối đa ở ô <strong>Điểm câu hỏi *</strong> bên dưới.</div>`;
        bindSchoolOpsListeners(root);
        bindStudentScoresSection(root, renderTeacherStudio);
      }

      // =========================================================
      // 10. VIEW 5B: ADMIN MANAGEMENT PORTAL
      // =========================================================
      function buildStudentScoresSectionHtml() {
        const sf = state.scoreFilter || { search: '', examId: 'all', mode: 'all' };
        const allHist = Array.isArray(state.history) ? state.history : [];
        const uniqueExams = [];
        const seenEx = new Set();
        allHist.forEach(h => {
          if (h.examId && !seenEx.has(h.examId)) {
            seenEx.add(h.examId);
            uniqueExams.push({ id: h.examId, title: h.title || h.examId });
          }
        });

        const getAcc = (h) => state.accounts.find(a => a.id === h.userId || (h.userEmail && a.email && a.email.toLowerCase() === h.userEmail.toLowerCase()));
        const filtered = allHist.filter(h => {
          if (sf.examId !== 'all' && h.examId !== sf.examId) return false;
          if (sf.mode !== 'all' && (h.mode || 'exam') !== sf.mode) return false;
          if (sf.search && sf.search.trim()) {
            const q = sf.search.trim().toLowerCase();
            const acc = getAcc(h);
            const hay = [h.userName, h.userEmail, acc && acc.name, acc && acc.email, acc && acc.phone, h.title, subjectName(h.subject)].filter(Boolean).join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        const totalSubs = filtered.length;
        const uniqueStudents = new Set(filtered.map(h => h.userId || h.userName || 'guest')).size;
        const avg10 = totalSubs ? (filtered.reduce((s, h) => s + Number(h.score10 ?? 0), 0) / totalSubs).toFixed(2) : '—';
        const max10 = totalSubs ? Math.max(...filtered.map(h => Number(h.score10 ?? 0))).toFixed(2) : '—';
        const fmtSec = (sec) => {
          const n = Math.max(0, Number(sec) || 0);
          return `${Math.floor(n / 60)}p ${String(n % 60).padStart(2, '0')}s`;
        };

        return `
          <section class="glass-panel rounded-2xl p-5 border border-sky-200/80 dark:border-slate-800 shadow-sm space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <h2 class="font-bold text-base text-knavy dark:text-white">Bảng điểm học sinh (${totalSubs} lượt nộp)</h2>
                  <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold ${(mysqlApi.ready || cloud.ready) ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300' : 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300'}">${mysqlApi.ready ? 'Máy chủ trường (' + esc(mysqlApi.dbName) + ')' : (cloud.ready ? 'Đã kết nối cơ sở dữ liệu' : 'Lưu cục bộ trên thiết bị')}</span>
                </div>
                <p class="text-xs text-slate-600 dark:text-slate-300 mt-0.5">Giáo viên và Quản trị viên theo dõi điểm số, thời gian làm bài và xuất danh sách điểm học sinh.</p>
              </div>
              <button type="button" class="export-scores-csv-btn px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-sm transition-colors">Xuất bảng điểm (CSV)</button>
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
              <div class="p-3 rounded-xl bg-sky-50/80 dark:bg-slate-800/80 border border-sky-100 dark:border-slate-700">
                <div class="font-mono text-lg font-extrabold text-sky-700 dark:text-sky-400">${totalSubs}</div>
                <div class="text-[11px] text-slate-600 dark:text-slate-400 font-semibold">Tổng lượt nộp</div>
              </div>
              <div class="p-3 rounded-xl bg-teal-50/80 dark:bg-slate-800/80 border border-teal-100 dark:border-slate-700">
                <div class="font-mono text-lg font-extrabold text-teal-700 dark:text-teal-400">${uniqueStudents}</div>
                <div class="text-[11px] text-slate-600 dark:text-slate-400 font-semibold">Học sinh đã thi</div>
              </div>
              <div class="p-3 rounded-xl bg-emerald-50/80 dark:bg-slate-800/80 border border-emerald-100 dark:border-slate-700">
                <div class="font-mono text-lg font-extrabold text-emerald-700 dark:text-emerald-400">${avg10}</div>
                <div class="text-[11px] text-slate-600 dark:text-slate-400 font-semibold">Điểm trung bình</div>
              </div>
              <div class="p-3 rounded-xl bg-amber-50/80 dark:bg-slate-800/80 border border-amber-100 dark:border-slate-700">
                <div class="font-mono text-lg font-extrabold text-amber-700 dark:text-amber-400">${max10}</div>
                <div class="text-[11px] text-slate-600 dark:text-slate-400 font-semibold">Điểm cao nhất</div>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input type="text" class="score-search-inp sm:col-span-5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs outline-none focus:border-sky-500" value="${esc(sf.search || '')}" placeholder="Tìm tên học sinh, email hoặc tên đề..." />
              <select class="score-exam-sel sm:col-span-4 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs outline-none focus:border-sky-500">
                <option value="all" ${sf.examId === 'all' ? 'selected' : ''}>Tất cả đề thi (${uniqueExams.length})</option>
                ${uniqueExams.map(ex => `<option value="${esc(ex.id)}" ${sf.examId === ex.id ? 'selected' : ''}>${esc(ex.title)}</option>`).join('')}
              </select>
              <select class="score-mode-sel sm:col-span-3 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs outline-none focus:border-sky-500">
                <option value="all" ${sf.mode === 'all' ? 'selected' : ''}>Mọi chế độ</option>
                <option value="exam" ${sf.mode === 'exam' ? 'selected' : ''}>Thi thật</option>
                <option value="practice" ${sf.mode === 'practice' ? 'selected' : ''}>Tự luyện</option>
              </select>
            </div>

            ${filtered.length === 0 ? `
              <div class="text-center py-8 px-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                Chưa có lượt nộp bài nào phù hợp với bộ lọc. Khi học sinh nộp bài, điểm số sẽ tự động hiển thị tại đây.
              </div>
            ` : `
              <div class="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 max-h-[420px] overflow-y-auto custom-scroll">
                <table class="w-full text-left border-collapse text-xs">
                  <thead class="bg-sky-50 dark:bg-slate-800 text-sky-900 dark:text-sky-200 sticky top-0 z-10">
                    <tr>
                      <th class="py-2.5 px-3 font-bold">Học sinh</th>
                      <th class="py-2.5 px-3 font-bold">Đề thi</th>
                      <th class="py-2.5 px-3 font-bold text-center">Chế độ</th>
                      <th class="py-2.5 px-3 font-bold text-center">Điểm số</th>
                      <th class="py-2.5 px-3 font-bold text-center">Thời gian</th>
                      <th class="py-2.5 px-3 font-bold text-center">Trạng thái</th>
                      <th class="py-2.5 px-3 font-bold">Ngày nộp</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-200/80 dark:divide-slate-800 bg-white dark:bg-slate-900/50">
                    ${filtered.map(h => {
                      const acc = getAcc(h);
                      const stuName = h.userName || (acc ? acc.name : 'Khách');
                      const stuEmail = h.userEmail || (acc ? acc.email : '');
                      const sc10 = Number(h.score10 ?? 0);
                      const scColor = sc10 >= 8 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300' : (sc10 >= 5 ? 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300' : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300');
                      const modeBadge = (h.mode || 'exam') === 'exam' ? '<span class="px-2 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 font-bold text-[10px]">Thi thật</span>' : '<span class="px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 font-bold text-[10px]">Tự luyện</span>';
                      const statusBadge = (h.hasEssayPending && !h.essayGraded) ? '<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">Chờ GV chấm</span>' : '<span class="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold text-[10px]">Đã chấm</span>';
                      const viol = Number(h.violationCount || 0) > 0 ? `<div class="text-[10px] text-rose-600 font-semibold mt-0.5">⚠ ${h.violationCount} cảnh báo</div>` : '';
                      return `
                        <tr class="hover:bg-sky-50/40 dark:hover:bg-slate-800/50 transition-colors">
                          <td class="py-2.5 px-3">
                            <div class="font-bold text-slate-900 dark:text-white">${esc(stuName)}</div>
                            ${stuEmail ? `<div class="text-[11px] font-mono text-slate-500 dark:text-slate-400">${esc(stuEmail)}</div>` : ''}
                          </td>
                          <td class="py-2.5 px-3 max-w-[240px]">
                            <div class="font-semibold text-slate-800 dark:text-slate-100 truncate" title="${esc(h.title || '')}">${esc(h.title || 'Bài kiểm tra')}</div>
                            <div class="text-[10px] text-slate-500">${esc(subjectName(h.subject))} · ${esc(termLabel(h.term))}</div>
                          </td>
                          <td class="py-2.5 px-3 text-center whitespace-nowrap">${modeBadge}${viol}</td>
                          <td class="py-2.5 px-3 text-center whitespace-nowrap">
                            <span class="inline-block px-2.5 py-0.5 rounded-lg font-mono font-extrabold ${scColor}">${sc10.toFixed(2)} đ</span>
                            ${h.totalMax ? `<div class="text-[10px] text-slate-500 mt-0.5">${Number(h.totalEarned || 0).toFixed(2)}/${Number(h.totalMax).toFixed(2)}</div>` : ''}
                          </td>
                          <td class="py-2.5 px-3 text-center font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">${fmtSec(h.elapsedSec)}</td>
                          <td class="py-2.5 px-3 text-center whitespace-nowrap">${statusBadge}</td>
                          <td class="py-2.5 px-3 text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">${esc(h.date || '')}</td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            `}
          </section>
        `;
      }

      function bindStudentScoresSection(root, rerenderFn) {
        const searchInp = root.querySelector('.score-search-inp');
        if (searchInp) {
          searchInp.addEventListener('input', (e) => {
            state.scoreFilter = { ...(state.scoreFilter || { search: '', examId: 'all', mode: 'all' }), search: e.target.value };
            rerenderFn(root);
            const again = root.querySelector('.score-search-inp');
            if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
          });
        }
        const exSel = root.querySelector('.score-exam-sel');
        if (exSel) {
          exSel.addEventListener('change', (e) => {
            state.scoreFilter = { ...(state.scoreFilter || { search: '', examId: 'all', mode: 'all' }), examId: e.target.value };
            rerenderFn(root);
          });
        }
        const modeSel = root.querySelector('.score-mode-sel');
        if (modeSel) {
          modeSel.addEventListener('change', (e) => {
            state.scoreFilter = { ...(state.scoreFilter || { search: '', examId: 'all', mode: 'all' }), mode: e.target.value };
            rerenderFn(root);
          });
        }
        const expBtn = root.querySelector('.export-scores-csv-btn');
        if (expBtn) {
          expBtn.addEventListener('click', () => {
            const allHist = Array.isArray(state.history) ? state.history : [];
            if (!allHist.length) { showToast('Chưa có dữ liệu điểm để xuất.', 'warn'); return; }
            const rows = [['Hoc sinh', 'Email', 'De thi', 'Mon', 'Che do', 'Diem thang 10', 'Diem tho', 'Diem toi da', 'Thoi gian (giay)', 'Canh bao', 'Trang thai', 'Ngay nop']];
            allHist.forEach(h => {
              const acc = state.accounts.find(a => a.id === h.userId);
              rows.push([
                h.userName || (acc ? acc.name : 'Khach'),
                h.userEmail || (acc ? acc.email : ''),
                h.title || '',
                subjectName(h.subject),
                (h.mode || 'exam') === 'exam' ? 'Thi that' : 'Tu luyen',
                Number(h.score10 ?? 0).toFixed(2),
                Number(h.totalEarned ?? 0).toFixed(2),
                Number(h.totalMax ?? 0).toFixed(2),
                Number(h.elapsedSec ?? 0),
                Number(h.violationCount ?? 0),
                (h.hasEssayPending && !h.essayGraded) ? 'Cho GV cham' : 'Da cham',
                h.date || ''
              ]);
            });
            const csv = '\uFEFF' + rows.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n');
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'dkschool-bang-diem-hoc-sinh.csv';
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            showToast('Đã tải xuống Bảng điểm học sinh (.csv)!', 'success');
          });
        }
      }

      function openAdminAccountModal(accId, adminRoot) {
        if (!canAccessAdmin()) return;
        const acc = state.accounts.find(a => a.id === accId);
        if (!acc) { showToast('Không tìm thấy thông tin tài khoản.', 'warn'); return; }
        const old = document.getElementById('adminAccountDetailModal');
        if (old) old.remove();

        const fmtDob = (d) => {
          if (!d) return 'Chưa cập nhật';
          const parts = String(d).split('-');
          return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : d;
        };
        const roleLabel = acc.role === 'admin' ? 'Quản trị viên (Admin)' : (acc.role === 'teacher' ? 'Giáo viên' : 'Học sinh');
        const roleBadge = acc.role === 'admin' ? 'bg-amber-100 text-amber-900' : acc.role === 'teacher' ? 'bg-teal-100 text-teal-900' : 'bg-sky-100 text-sky-900';
        const initials = (acc.name || 'U').trim().split(/\s+/).slice(-2).map(w => w[0] || '').join('').toUpperCase();
        const fbUrl = safeExternalUrl(acc.facebook);

        // Learning stats from history
        const userHist = (state.history || []).filter(h => (h.userId && h.userId === acc.id) || (h.userEmail && acc.email && h.userEmail.toLowerCase() === acc.email.toLowerCase()));
        const totalTries = userHist.length;
        const avgScore = totalTries ? (userHist.reduce((s, h) => s + Number(h.score10 ?? h.score ?? 0), 0) / totalTries).toFixed(2) : '—';
        const bestScore = totalTries ? Math.max(...userHist.map(h => Number(h.score10 ?? h.score ?? 0))).toFixed(2) : '—';
        const latestExam = totalTries ? (userHist[0].title || userHist[0].examTitle || 'Bài thi') : 'Chưa có lượt thi';

        const modal = document.createElement('div');
        modal.id = 'adminAccountDetailModal';
        modal.className = 'fixed inset-0 z-[90] bg-slate-950/65 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-fade';
        modal.innerHTML = `
          <div class="bg-white dark:bg-slate-900 rounded-[28px] border border-sky-200/90 dark:border-slate-700 shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto custom-scroll">
            <div class="bg-gradient-to-r from-sky-700 via-sky-600 to-sky-700 text-white p-5 rounded-t-[28px] flex items-center justify-between gap-4">
              <div class="flex items-center gap-3.5 min-w-0">
                ${acc.avatar ? `<img src="${acc.avatar}" alt="${esc(acc.name)}" class="w-14 h-14 rounded-2xl object-cover border-2 border-white/70 shadow shrink-0" />` : `<div class="w-14 h-14 rounded-2xl bg-white/20 text-white font-extrabold text-lg flex items-center justify-center border border-white/30 shrink-0">${esc(initials)}</div>`}
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <h3 class="font-extrabold text-lg truncate">${esc(acc.name)}</h3>
                    <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full ${roleBadge}">${roleLabel}</span>
                    ${acc.active === false ? '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-500 text-white">Đã khóa</span>' : '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-400/25 text-emerald-100 border border-emerald-300/40">Đang hoạt động</span>'}
                  </div>
                  <div class="text-xs text-sky-100 font-mono mt-0.5 truncate">${esc(acc.email)}</div>
                </div>
              </div>
              <button type="button" id="closeAdminAccModalBtn" class="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white font-bold flex items-center justify-center shrink-0">✕</button>
            </div>

            <div class="p-5 space-y-5">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div class="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Email đăng nhập</div>
                  <div class="flex items-center justify-between gap-2 mt-0.5">
                    <span class="font-mono font-bold text-slate-900 dark:text-white truncate">${esc(acc.email)}</span>
                    <button type="button" data-copy-text="${esc(acc.email)}" class="adm-copy-btn px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300 font-bold text-[10px] shrink-0">Chép</button>
                  </div>
                </div>

                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div class="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Ngày sinh · Giới tính</div>
                  <div class="font-bold text-slate-900 dark:text-white mt-0.5">${esc(fmtDob(acc.dob))} · ${esc(acc.gender || 'Chưa cập nhật')}</div>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div class="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">${acc.role === 'teacher' ? 'Chức vụ · Môn phụ trách' : 'Khối lớp · Tổ hợp môn'}</div>
                  <div class="font-bold text-slate-900 dark:text-white mt-0.5">${acc.role === 'teacher' ? esc((acc.position || 'Giáo viên') + (acc.subject ? ' · ' + acc.subject : '')) : esc((acc.grade ? 'Lớp ' + acc.grade : 'Chưa chọn lớp') + (acc.combo ? ' · Tổ hợp ' + acc.combo : ''))}</div>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div class="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Trường học</div>
                  <div class="font-bold text-slate-900 dark:text-white mt-0.5">${esc(acc.school || 'Chưa cập nhật')}</div>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div class="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Tỉnh / Thành phố</div>
                  <div class="font-bold text-slate-900 dark:text-white mt-0.5">${esc(acc.province || 'Chưa cập nhật')}</div>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div class="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Mã tài khoản · Ngày tạo</div>
                  <div class="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5">${esc(acc.id)} · ${esc(acc.createdAt || 'Hệ thống')}</div>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div class="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Facebook</div>
                  <div class="font-semibold text-slate-900 dark:text-white mt-0.5 truncate">${fbUrl ? `<a href="${esc(fbUrl)}" target="_blank" rel="noopener noreferrer" class="text-sky-600 dark:text-sky-400 hover:underline">${esc(fbUrl)}</a>` : 'Chưa liên kết'}</div>
                </div>
              </div>

              ${acc.bio ? `<div class="p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-100 dark:border-sky-900 text-xs"><span class="font-bold text-sky-800 dark:text-sky-300">Giới thiệu:</span> <span class="text-slate-700 dark:text-slate-300">${esc(acc.bio)}</span></div>` : ''}

              <div class="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div class="text-xs font-extrabold text-knavy dark:text-white mb-2">Thống kê học tập trên thiết bị này</div>
                <div class="grid grid-cols-3 gap-2 text-center">
                  <div class="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"><div class="font-mono text-base font-extrabold text-sky-600">${totalTries}</div><div class="text-[11px] text-slate-500">Lượt nộp bài</div></div>
                  <div class="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"><div class="font-mono text-base font-extrabold text-emerald-600">${avgScore}</div><div class="text-[11px] text-slate-500">Điểm TB</div></div>
                  <div class="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"><div class="font-mono text-base font-extrabold text-amber-600">${bestScore}</div><div class="text-[11px] text-slate-500">Điểm cao nhất</div></div>
                </div>
                <div class="text-[11px] text-slate-500 dark:text-slate-400 mt-2 truncate">Bài gần nhất: <strong class="text-slate-700 dark:text-slate-200">${esc(latestExam)}</strong></div>
              </div>

              ${acc.role !== 'admin' ? `
                <form id="adminResetStuPassForm" class="pt-3 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-2">
                  <input type="text" id="adminResetStuPassInput" required minlength="6" placeholder="Đặt lại mật khẩu mới cho tài khoản này (≥ 6 ký tự)..." class="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono outline-none focus:border-sky-500" />
                  <button type="submit" class="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold">Đặt lại mật khẩu</button>
                </form>
              ` : ''}
            </div>
          </div>
        `;
        document.body.appendChild(modal);

        const closeModal = () => modal.remove();
        modal.querySelector('#closeAdminAccModalBtn').addEventListener('click', closeModal);
        modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
        modal.querySelectorAll('.adm-copy-btn').forEach(b => {
          b.addEventListener('click', () => {
            if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.copyText || '');
            showToast('Đã sao chép: ' + b.dataset.copyText, 'success');
          });
        });
        const resetForm = modal.querySelector('#adminResetStuPassForm');
        if (resetForm) {
          resetForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const np = modal.querySelector('#adminResetStuPassInput').value.trim();
            if (np.length < 6) { showToast('Mật khẩu mới cần tối thiểu 6 ký tự.', 'warn'); return; }
            acc.passwordHash = hashPassword(np);
            delete acc.password;
            safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
            showToast(`Đã đặt lại mật khẩu mới cho ${acc.name}!`, 'success');
            modal.querySelector('#adminResetStuPassInput').value = '';
          });
        }
      }

      function renderAdminPanel(root) {
        if (!canAccessAdmin()) {
          showToast('Chỉ tài khoản Admin mới có quyền truy cập mục Quản trị.', 'error');
          navigate('dashboard');
          return;
        }
        const totalStudents = state.accounts.filter(a => a.role === 'student').length;
        const totalTeachers = state.accounts.filter(a => a.role === 'teacher').length;
        const allExams = getAllExams();

        root.innerHTML = `
          <div class="space-y-6 animate-fade">
            <section class="hero-mesh rounded-3xl text-white p-6 shadow-lg flex flex-wrap items-center justify-between gap-4">
              <div>
                <div class="text-xs font-bold text-kyellow uppercase tracking-wider">Khu vực Quản trị viên</div>
                <h1 class="text-xl sm:text-2xl font-extrabold mt-0.5">Quản lý Tài khoản và Đề thi</h1>
                <p class="text-xs sm:text-sm text-slate-300 mt-1">Quản lý tài khoản, cấp quyền Giáo viên và kiểm duyệt toàn bộ bài kiểm tra trên hệ thống.</p>
              </div>
              <div class="grid grid-cols-3 gap-3 text-center">
                <div class="bg-slate-950/60 px-4 py-2.5 rounded-xl border border-white/15"><div class="font-mono text-xl font-bold text-ksky">${totalStudents}</div><div class="text-[11px] font-semibold text-sky-100/90">Học sinh</div></div>
                <div class="bg-slate-950/60 px-4 py-2.5 rounded-xl border border-white/15"><div class="font-mono text-xl font-bold text-kmint">${totalTeachers}</div><div class="text-[11px] font-semibold text-sky-100/90">Giáo viên</div></div>
                <div class="bg-slate-950/60 px-4 py-2.5 rounded-xl border border-white/15"><div class="font-mono text-xl font-bold text-kyellow">${allExams.length}</div><div class="text-[11px] font-semibold text-sky-100/90">Đề thi</div></div>
              </div>
            </section>

            <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <section class="lg:col-span-5 glass-panel rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
                <h2 class="font-bold text-base text-knavy dark:text-white">Cấp tài khoản Giáo viên mới</h2>
                <form id="adminCreateTeacherForm" class="space-y-3">
                  <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Họ và tên Giáo viên</label>
                    <input type="text" id="newGvName" required placeholder="VD: Thầy Trần Văn Hùng" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm outline-none focus:ring-2 focus:ring-ksky" />
                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Email đăng nhập</label>
                      <input type="email" id="newGvEmail" required placeholder="hung.toan@gmail.com" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-ksky" />
                    </div>
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Chức vụ</label>
                      <input type="text" id="newGvPosition" value="Giáo viên" placeholder="VD: Giáo viên Toán, Tổ trưởng..." class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-ksky" />
                    </div>
                  </div>
                  <div class="grid grid-cols-2 gap-2.5">
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Mật khẩu cấp</label>
                      <input type="text" id="newGvPass" required placeholder="Tối thiểu 6 ký tự..." class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm font-mono outline-none focus:ring-2 focus:ring-ksky" />
                    </div>
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Môn phụ trách</label>
                      <select id="newGvSubject" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm">
                        ${SUBJECTS.filter(s => s.id !== 'all' && !s.id.startsWith('vact-')).map(s => `<option value="${s.name}">${s.name}</option>`).join('')}
                      </select>
                    </div>
                  </div>
                  <div class="grid grid-cols-2 gap-2.5">
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Ngày sinh</label>
                      <input type="date" id="newGvDob" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-ksky" />
                    </div>
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Giới tính</label>
                      <select id="newGvGender" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm">
                        <option value="Nam">Nam</option>
                        <option value="Nữ">Nữ</option>
                      </select>
                    </div>
                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Tỉnh/ Thành phố (34 tỉnh, thành)</label>
                      <select id="newGvProvince" class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm">
                        <option value="">-- Chọn Tỉnh / Thành phố --</option>
                        ${VN_PROVINCES.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}
                      </select>
                    </div>

                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Trường học</label>
                      <input type="text" id="newGvSchool" placeholder="VD: THCS Và THPT ..." class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-ksky" />
                    </div>
                    <div>
                      <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Facebook (tùy chọn)</label>
                      <input type="text" id="newGvFacebook" placeholder="https://www.facebook.com/..." class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-ksky" />
                    </div>
                  </div>
                  <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Giới thiệu bản thân (tùy chọn)</label>
                    <textarea id="newGvBio" rows="2" maxlength="500" placeholder="Kinh nghiệm giảng dạy, chuyên môn..." class="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-ksky"></textarea>
                  </div>
                  <button type="submit" class="w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-sm transition-colors">+ Cấp tài khoản Giáo viên</button>
                </form>

                <div class="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <h3 class="font-bold text-sm text-slate-900 dark:text-white">Đổi mật khẩu Admin</h3>
                  <form id="adminChangePassForm" class="flex gap-2">
                    <input type="password" id="newAdminPassInput" required minlength="6" placeholder="Mật khẩu mới (≥ 6 ký tự)" class="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs outline-none focus:border-sky-500" />
                    <button type="submit" class="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-700 text-white text-xs font-bold hover:bg-slate-800">Lưu</button>
                  </form>
                </div>

                <div class="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <h3 class="font-bold text-sm text-slate-900 dark:text-white">Thông báo toàn trường</h3>
                  <form id="adminAnnouncementForm" class="space-y-2">
                    <textarea id="adminAnnouncementText" rows="2" placeholder="VD: Lịch thi thử THPT đợt 1 mở lúc 20:00 tối thứ Bảy..." class="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs outline-none focus:border-sky-500">${esc(state.announcement ? state.announcement.text : '')}</textarea>
                    <div class="flex gap-2">
                      <button type="submit" class="flex-1 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold">Đăng thông báo</button>
                      ${state.announcement && state.announcement.text ? '<button type="button" id="clearAnnouncementBtn" class="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-rose-600">Gỡ bỏ</button>' : ''}
                    </div>
                  </form>
                </div>

                <div class="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div class="flex items-center justify-between gap-2">
                    <h3 class="font-bold text-sm text-slate-900 dark:text-white">Cơ sở dữ liệu (Firebase Firestore)</h3>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ${cloud.ready ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">${cloud.ready ? '🟢 Đã kết nối' : '🟡 Chưa kết nối'}</span>
                  </div>
                  <p class="text-[11px] text-slate-600 dark:text-slate-400">Dán cấu hình JSON của Firebase Web App để lưu điểm thi, tài khoản và đề thi lên Database đám mây (đồng bộ tất cả học sinh, giáo viên trên mọi máy).</p>
                  <form id="adminFirebaseCfgForm" class="space-y-2">
                    <textarea id="adminFirebaseCfgInput" rows="3" placeholder='{"apiKey":"...","authDomain":"...","projectId":"...","storageBucket":"...","messagingSenderId":"...","appId":"..."}' class="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-mono outline-none focus:border-sky-500">${FIREBASE_CONFIG.projectId ? esc(JSON.stringify(FIREBASE_CONFIG)) : ''}</textarea>
                    <div class="flex gap-2">
                      <button type="submit" class="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Lưu & Kết nối Database</button>
                      ${FIREBASE_CONFIG.projectId ? '<button type="button" id="clearFirebaseCfgBtn" class="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-rose-600">Ngắt</button>' : ''}
                    </div>
                  </form>
                </div>
              </section>

              <section class="lg:col-span-7 glass-panel rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h2 class="font-bold text-base text-knavy dark:text-white">Danh sách & Thông tin tài khoản (${state.accounts.length})</h2>
                  <div class="flex items-center gap-2 w-full sm:w-auto">
                    <button type="button" id="adminExportCsvBtn" class="px-2.5 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-xs font-bold hover:bg-sky-100 shrink-0">Xuất Excel (CSV)</button>
                    <input type="text" id="adminSearchAccInput" value="${esc(state.adminSearch)}" placeholder="Tìm tên, email, trường..." class="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs w-full sm:w-56 outline-none focus:border-sky-500" />
                  </div>
                </div>
                <div class="flex flex-wrap items-center gap-1.5">
                  ${[
                    { id: 'all', label: `Tất cả (${state.accounts.length})` },
                    { id: 'student', label: `Học sinh (${totalStudents})` },
                    { id: 'teacher', label: `Giáo viên (${totalTeachers})` },
                    { id: 'admin', label: `Admin (${state.accounts.filter(a => a.role === 'admin').length})` }
                  ].map(rf => `<button type="button" data-admin-role-filter="${rf.id}" class="admin-role-filter-btn px-3 py-1 rounded-full text-xs font-bold transition-colors ${(state.adminRoleFilter || 'all') === rf.id ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-700'}">${rf.label}</button>`).join('')}
                </div>
                <div class="space-y-2.5 max-h-[520px] overflow-y-auto custom-scroll pr-1">
                  ${(() => {
                    const q = (state.adminSearch || '').trim().toLowerCase();
                    const rFilter = state.adminRoleFilter || 'all';
                    const filtered = state.accounts.filter(a => {
                      if (rFilter !== 'all' && a.role !== rFilter) return false;
                      if (!q) return true;
                      const hay = [a.name, a.email, a.phone, a.school, a.province, a.grade, a.combo, a.subject].filter(Boolean).join(' ').toLowerCase();
                      return hay.includes(q);
                    });
                    if (!filtered.length) return '<div class="text-center py-8 text-xs text-slate-500 dark:text-slate-400">Không tìm thấy tài khoản nào phù hợp.</div>';
                    const fmtDob = (d) => {
                      if (!d) return '';
                      const parts = String(d).split('-');
                      return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : d;
                    };
                    return filtered.map(acc => {
                      const roleBadge = acc.role === 'admin' ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-kyellow' : acc.role === 'teacher' ? 'bg-teal-100 text-teal-900 dark:bg-teal-900/50 dark:text-kmint' : 'bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-ksky';
                      const roleLabel = acc.role === 'admin' ? 'Admin' : (acc.role === 'teacher' ? 'Giáo viên' : 'Học sinh');
                      const initials = (acc.name || 'U').trim().split(/\s+/).slice(-2).map(w => w[0] || '').join('').toUpperCase();
                      const metaBits = [
                        acc.gender ? acc.gender : '',
                        acc.dob ? 'NS: ' + fmtDob(acc.dob) : '',
                        
                        acc.grade ? 'Lớp ' + acc.grade : '',
                        acc.school ? acc.school : ''
                      ].filter(Boolean);
                      return `<div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-sky-300 dark:hover:border-sky-700 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${acc.active === false ? 'opacity-60' : ''}">
                        <div class="flex items-start gap-3 min-w-0">
                          ${acc.avatar ? `<img src="${acc.avatar}" alt="${esc(acc.name)}" class="w-10 h-10 rounded-full object-cover border border-sky-200 shrink-0" />` : `<div class="w-10 h-10 rounded-full bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300 font-extrabold text-xs flex items-center justify-center shrink-0">${esc(initials)}</div>`}
                          <div class="min-w-0">
                            <div class="flex flex-wrap items-center gap-1.5">
                              <span class="font-bold text-sm text-slate-900 dark:text-white">${esc(acc.name)}</span>
                              <span class="text-[11px] font-bold px-2 py-0.5 rounded-md ${roleBadge}">${roleLabel}</span>
                              ${acc.active === false ? '<span class="text-[11px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800">Đã khóa</span>' : ''}
                            </div>
                            <div class="text-xs text-slate-600 dark:text-slate-300 font-mono mt-0.5 truncate">${esc(acc.email)}${acc.subject ? ' · ' + esc(acc.subject) : ''}</div>
                            ${metaBits.length ? `<div class="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap gap-x-2 gap-y-0.5">${metaBits.map(m => `<span>${esc(m)}</span>`).join('<span class="text-slate-300 dark:text-slate-600">•</span>')}</div>` : ''}
                          </div>
                        </div>
                        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button type="button" data-acc-view="${acc.id}" class="acc-view-btn px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/70 dark:hover:bg-sky-900/70 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-xs font-bold">Xem thông tin</button>
                          ${acc.role !== 'admin' ? `
                            ${acc.role === 'student' ? `<button type="button" data-acc-promote="${acc.id}" class="acc-promote-btn px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold">Cấp GV</button>` : `<button type="button" data-acc-demote="${acc.id}" class="acc-demote-btn px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-xs font-bold">Hạ HS</button>`}
                            <button type="button" data-acc-toggle="${acc.id}" class="acc-toggle-btn px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold text-rose-600 dark:text-kcoral">${acc.active === false ? 'Mở khóa' : 'Khóa'}</button>
                          ` : ''}
                        </div>
                      </div>`;
                    }).join('');
                  })()}
                </div>
              </section>
            </div>

            ${buildSchoolOpsSectionHtml()}
            ${buildStudentScoresSectionHtml()}

            <section class="glass-panel rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="font-bold text-base text-knavy dark:text-white">Quản lý Kho đề thi (${allExams.length} đề)</h2>
                <button type="button" id="adminGoCreateExamBtn" class="px-3.5 py-2 rounded-xl bg-kskyDark text-white text-xs font-bold hover:bg-sky-700">+ Soạn đề mới</button>
              </div>
              ${allExams.length === 0 ? '<p class="text-xs text-slate-600 dark:text-slate-300 py-2">Kho đề hiện đang trống. Bấm <strong>+ Soạn đề mới</strong> để bắt đầu đăng đề.</p>' : `
                <div class="space-y-2">
                  ${allExams.map(ex => `<div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div class="min-w-0">
                      <div class="flex flex-wrap items-center gap-1.5 text-[11px]"><span class="px-2 py-0.5 rounded bg-knavy text-white font-bold">${esc(subjectName(ex.subject))}</span><span class="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">${esc(termLabel(ex.term))} · ${esc(subTypeLabel(ex.subType))}</span><span class="text-slate-600 dark:text-slate-300">Tác giả: ${esc(ex.author || 'DKSCHOOL')}</span></div>
                      <div class="font-bold text-sm mt-1">${esc(ex.title)}</div>
                    </div>
                    <div class="flex items-center gap-2">
                      <button type="button" data-admin-preview="${ex.id}" class="admin-preview-btn px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold">Kiểm duyệt</button>
                      <button type="button" data-admin-del-exam="${ex.id}" class="admin-del-exam-btn px-3 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-kcoral text-xs font-bold">Xóa đề</button>
                    </div>
                  </div>`).join('')}
                </div>
              `}
            </section>
          </div>
        `;

        document.getElementById('adminCreateTeacherForm').addEventListener('submit', async e => {
          e.preventDefault();
          const name = document.getElementById('newGvName').value.trim();
          const email = document.getElementById('newGvEmail').value.trim().toLowerCase();
          const password = document.getElementById('newGvPass').value.trim();
          const subject = document.getElementById('newGvSubject').value;
          const gvExtra = {
            position: (document.getElementById('newGvPosition').value || '').trim() || 'Giáo viên',
            dob: document.getElementById('newGvDob').value || '',
            gender: document.getElementById('newGvGender').value || 'Nam',
            province: document.getElementById('newGvProvince').value || '',
            phone: '',
            school: (document.getElementById('newGvSchool').value || '').trim(),
            facebook: safeExternalUrl(document.getElementById('newGvFacebook').value || ''),
            bio: (document.getElementById('newGvBio').value || '').trim().slice(0, 500)
          };
          if (cloud.ready) {
            try {
              const cred = await cloud.sdk.createUserWithEmailAndPassword(cloud.secondaryAuth, email, password);
              await cloud.sdk.setDoc(cloud.sdk.doc(cloud.db, 'users', cred.user.uid), {
                name, email, role: 'teacher', combo: 'ALL', subject, ...gvExtra, active: true, xp: 0, streak: 0, createdAt: new Date().toLocaleDateString('vi-VN')
              });
              await cloud.sdk.signOut(cloud.secondaryAuth);
              showToast(`Đã cấp tài khoản Giáo viên đám mây cho ${name}!`, 'success');
              renderAdminPanel(root);
            } catch (err) {
              showToast('Không tạo được tài khoản trên Firebase (kiểm tra email trùng hoặc mật khẩu ≥ 6 ký tự).', 'error');
            }
            return;
          }
          if (password.length < 6) { showToast('Mật khẩu cấp cho Giáo viên cần tối thiểu 6 ký tự.', 'warn'); return; }
          if (state.accounts.some(a => a.email.toLowerCase() === email)) { showToast('Email này đã tồn tại!', 'warn'); return; }
          state.accounts.push({ id: 'acc-gv-' + Date.now(), name, email, passwordHash: hashPassword(password), role: 'teacher', combo: 'ALL', subject, ...gvExtra, active: true, createdAt: new Date().toLocaleDateString('vi-VN') });
          safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          showToast(`Đã cấp tài khoản Giáo viên cho ${name}!`, 'success');
          renderAdminPanel(root);
        });
        root.querySelectorAll('.acc-promote-btn').forEach(btn => btn.addEventListener('click', () => { const acc = state.accounts.find(a => a.id === btn.dataset.accPromote); if (acc) { acc.role = 'teacher'; safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts); syncCloudUserStats(acc); showToast(`Đã cấp quyền GV cho ${acc.name}.`, 'success'); renderAdminPanel(root); } }));
        root.querySelectorAll('.acc-demote-btn').forEach(btn => btn.addEventListener('click', () => { const acc = state.accounts.find(a => a.id === btn.dataset.accDemote); if (acc) { acc.role = 'student'; safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts); syncCloudUserStats(acc); showToast(`Đã hạ ${acc.name} về Học sinh.`, 'info'); renderAdminPanel(root); } }));
        root.querySelectorAll('.acc-toggle-btn').forEach(btn => btn.addEventListener('click', () => { const acc = state.accounts.find(a => a.id === btn.dataset.accToggle); if (acc) { acc.active = acc.active === false ? true : false; safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts); syncCloudUserStats(acc); renderAdminPanel(root); } }));
        document.getElementById('adminGoCreateExamBtn').addEventListener('click', () => navigate('teacher'));
        root.querySelectorAll('.admin-preview-btn').forEach(btn => btn.addEventListener('click', () => startExam(btn.dataset.adminPreview, 'practice')));
        root.querySelectorAll('.admin-del-exam-btn').forEach(btn => btn.addEventListener('click', () => deleteExamById(btn.dataset.adminDelExam)));
        root.querySelectorAll('.admin-role-filter-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            state.adminRoleFilter = btn.dataset.adminRoleFilter || 'all';
            renderAdminPanel(root);
          });
        });
        root.querySelectorAll('.acc-view-btn').forEach(btn => {
          btn.addEventListener('click', () => openAdminAccountModal(btn.dataset.accView, root));
        });
        const exportCsvBtn = document.getElementById('adminExportCsvBtn');
        if (exportCsvBtn) {
          exportCsvBtn.addEventListener('click', () => {
            const rows = [['Ho ten', 'Email', 'Vai tro', 'Gioi tinh', 'Ngay sinh', 'Lop', 'To hop', 'Truong hoc', 'Tinh/TP', 'Trang thai']];
            state.accounts.forEach(a => rows.push([
              a.name || '', a.email || '', a.role || '', a.gender || '', a.dob || '',
              a.grade || '', a.combo || '', a.school || '', a.province || '', a.active === false ? 'Khoa' : 'Hoat dong'
            ]));
            const csv = '\uFEFF' + rows.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n');
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'dkschool-danh-sach-tai-khoan.csv';
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            showToast('Đã tải xuống danh sách tài khoản (.csv)!', 'success');
          });
        }
        bindSchoolOpsListeners(root);
        bindStudentScoresSection(root, renderAdminPanel);
        const adminSearchEl = document.getElementById('adminSearchAccInput');
        if (adminSearchEl) {
          adminSearchEl.addEventListener('input', e => {
            state.adminSearch = e.target.value;
            renderAdminPanel(root);
            const again = document.getElementById('adminSearchAccInput');
            if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
          });
        }
        document.getElementById('adminChangePassForm').addEventListener('submit', async e => {
          e.preventDefault();
          const newPass = document.getElementById('newAdminPassInput').value.trim();
          if (newPass.length < 6) { showToast('Mật khẩu cần tối thiểu 6 ký tự.', 'warn'); return; }
          if (cloud.ready && cloud.auth && cloud.auth.currentUser) {
            try {
              await cloud.sdk.updatePassword(cloud.auth.currentUser, newPass);
              document.getElementById('newAdminPassInput').value = '';
              showToast('Đã đổi mật khẩu Quản trị viên trên Firebase thành công!', 'success');
            } catch (err) {
              showToast('Vì lý do bảo mật, hãy đăng xuất rồi đăng nhập lại trước khi đổi mật khẩu.', 'warn');
            }
            return;
          }
          const adminAcc = state.accounts.find(a => state.user && a.id === state.user.id) || state.accounts.find(a => a.role === 'admin');
          if (adminAcc) {
            adminAcc.passwordHash = hashPassword(newPass);
            delete adminAcc.password;
            safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
            document.getElementById('newAdminPassInput').value = '';
            showToast('Đã cập nhật mật khẩu Quản trị viên mới thành công!', 'success');
          }
        });
        document.getElementById('adminAnnouncementForm').addEventListener('submit', e => {
          e.preventDefault();
          const text = document.getElementById('adminAnnouncementText').value.trim();
          if (!text) { showToast('Vui lòng nhập nội dung thông báo.', 'warn'); return; }
          state.announcement = { text, updatedAt: new Date().toLocaleString('vi-VN') };
          state.announcementDismissed = false;
          safeSet(STORAGE_KEYS.ANNOUNCEMENT, state.announcement); syncCloudAnnouncement(state.announcement);
          showToast('Đã phát thông báo toàn trường lên Kho đề thi!', 'success');
          renderAdminPanel(root);
        });
        const fbCfgForm = document.getElementById('adminFirebaseCfgForm');
        if (fbCfgForm) {
          fbCfgForm.addEventListener('submit', e => {
            e.preventDefault();
            const raw = (document.getElementById('adminFirebaseCfgInput').value || '').trim();
            try {
              const parsed = JSON.parse(raw);
              if (!parsed.apiKey || !parsed.projectId) {
                showToast('Thiếu apiKey hoặc projectId trong cấu hình Firebase.', 'warn');
                return;
              }
              localStorage.setItem('dkschool_firebase_cfg_v1', JSON.stringify(parsed));
              showToast('Đã lưu cấu hình Firebase Firestore! Đang tải lại để kết nối...', 'success');
              setTimeout(() => location.reload(), 900);
            } catch (err) {
              showToast('JSON cấu hình Firebase không hợp lệ. Hãy kiểm tra lại dấu ngoặc kép.', 'error');
            }
          });
        }
        const clearFbBtn = document.getElementById('clearFirebaseCfgBtn');
        if (clearFbBtn) {
          clearFbBtn.addEventListener('click', () => {
            localStorage.removeItem('dkschool_firebase_cfg_v1');
            showToast('Đã ngắt cấu hình Firebase cục bộ. Đang tải lại...', 'info');
            setTimeout(() => location.reload(), 700);
          });
        }
        const clearAnnBtn = document.getElementById('clearAnnouncementBtn');
        if (clearAnnBtn) {
          clearAnnBtn.addEventListener('click', () => {
            state.announcement = null;
            safeSet(STORAGE_KEYS.ANNOUNCEMENT, null); syncCloudAnnouncement(null);
            showToast('Đã gỡ thông báo toàn trường.', 'info');
            renderAdminPanel(root);
          });
        }
      }


      // =========================================================
      // 10B. VIEW 5C: DIỄN ĐÀN CHUNG (NÂNG CẤP CHUYÊN NGHIỆP + ĐÍNH KÈM ẢNH)
      // =========================================================
      function renderForum(root) {
        const totalReplies = state.forumPosts.reduce((sum, p) => sum + ((p.comments || []).length), 0);
        const solvedCount = state.forumPosts.filter(p => p.solved).length;
        const q = (state.forumFilter.search || '').trim().toLowerCase();
        const tagF = state.forumFilter.tag || 'all';
        const subjF = state.forumFilter.subject || 'all';
        const sortF = state.forumFilter.sort || 'newest';
        const bookmarks = Array.isArray(state.forumBookmarks) ? state.forumBookmarks : [];

        const FORUM_SUBJECTS = [
          'Chung', 'Toán học', 'Vật lý', 'Hóa học', 'Sinh học',
          'Ngữ văn', 'Tiếng Anh', 'Lịch sử', 'Địa lí', 'GDKT&PL', 'Tin học', 'Công nghệ'
        ];

        const getMemberAvatar = (authorId, authorName, sizeCls = 'w-10 h-10 text-sm') => {
          const acc = (state.accounts || []).find(a => a.id === authorId) || (state.user && state.user.id === authorId ? state.user : null);
          if (acc && acc.avatar) {
            return `<img src="${acc.avatar}" alt="${esc(authorName || 'Thành viên')}" class="${sizeCls} rounded-full object-cover border border-sky-200 dark:border-slate-700 shrink-0" />`;
          }
          const initial = esc((authorName || 'D').charAt(0).toUpperCase());
          return `<div class="${sizeCls} rounded-full bg-gradient-to-br from-sky-500 to-blue-700 text-white font-extrabold flex items-center justify-center shrink-0 shadow-xs">${initial}</div>`;
        };

        const roleTag = (role) => {
          if (role === 'admin') return '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-kyellow border border-amber-200/70 dark:border-amber-800">Quản trị viên</span>';
          if (role === 'teacher') return '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-100 text-teal-900 dark:bg-teal-900/50 dark:text-kmint border border-teal-200/70 dark:border-teal-800">Giáo viên</span>';
          return '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800">Học sinh</span>';
        };

        const filtered = state.forumPosts
          .filter(p => {
            if (tagF === '__saved__') {
              if (!bookmarks.includes(p.id)) return false;
            } else if (tagF !== 'all' && p.tag !== tagF) {
              return false;
            }
            if (subjF !== 'all' && (p.subject || 'Chung') !== subjF) return false;
            if (sortF === 'unsolved' && p.solved) return false;
            if (q) {
              const hay = `${p.title || ''} ${p.content || ''} ${p.authorName || ''} ${p.subject || ''} ${p.tag || ''}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          })
          .sort((a, b) => {
            if ((b.pinned ? 1 : 0) !== (a.pinned ? 1 : 0)) return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
            if (sortF === 'popular') return ((b.likes || []).length - (a.likes || []).length) || ((b.comments || []).length - (a.comments || []).length) || (b.createdTs - a.createdTs);
            return b.createdTs - a.createdTs;
          });

        // Compute real top contributors from actual forum activity
        const contribMap = {};
        state.forumPosts.forEach(p => {
          if (p.authorId) {
            contribMap[p.authorId] = contribMap[p.authorId] || { id: p.authorId, name: p.authorName, role: p.authorRole, posts: 0, replies: 0 };
            contribMap[p.authorId].posts++;
          }
          (p.comments || []).forEach(c => {
            if (c.authorId) {
              contribMap[c.authorId] = contribMap[c.authorId] || { id: c.authorId, name: c.authorName, role: c.authorRole, posts: 0, replies: 0 };
              contribMap[c.authorId].replies++;
            }
          });
        });
        const topContributors = Object.values(contribMap)
          .sort((a, b) => (b.posts * 2 + b.replies) - (a.posts * 2 + a.replies))
          .slice(0, 5);

        const categoryList = [
          { id: 'all', label: 'Tất cả bài viết', count: state.forumPosts.length },
          { id: 'Hỏi bài tập', label: 'Hỏi bài tập', count: state.forumPosts.filter(p => p.tag === 'Hỏi bài tập').length },
          { id: 'Chia sẻ tài liệu', label: 'Chia sẻ tài liệu', count: state.forumPosts.filter(p => p.tag === 'Chia sẻ tài liệu').length },
          { id: 'Góc ôn thi THPT', label: 'Góc ôn thi THPT', count: state.forumPosts.filter(p => p.tag === 'Góc ôn thi THPT').length },
          { id: 'Trò chuyện chung', label: 'Trò chuyện chung', count: state.forumPosts.filter(p => p.tag === 'Trò chuyện chung').length },
          { id: '__saved__', label: 'Bài viết đã lưu', count: state.forumPosts.filter(p => bookmarks.includes(p.id)).length }
        ];

        root.innerHTML = `
          <div class="max-w-6xl mx-auto space-y-5 animate-fade">
            <!-- Flagship Peace-Blue Forum Banner -->
            <section class="hero-mesh rounded-3xl text-white p-6 sm:p-7 shadow-md relative overflow-hidden">
              <div class="pointer-events-none absolute -top-14 -right-14 w-48 h-48 rounded-full bg-white/10 blur-2xl"></div>
              <div class="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                <div class="space-y-2">
                  <div class="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                    <span class="px-2.5 py-1 rounded-full bg-white/15 border border-white/20 text-white">${state.forumPosts.length} bài viết</span>
                    <span class="px-2.5 py-1 rounded-full bg-white/15 border border-white/20 text-white">${totalReplies} phản hồi</span>
                    <span class="px-2.5 py-1 rounded-full bg-emerald-400/20 border border-emerald-200/40 text-emerald-100">✓ ${solvedCount} đã giải đáp</span>
                  </div>
                  <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight">Diễn đàn Học tập DKSCHOOL</h1>
                  <p class="text-xs sm:text-sm text-sky-100 max-w-2xl leading-relaxed">Hỏi đáp bài tập kèm ảnh &amp; tài liệu, bình chọn lời giải hay nhất và trao đổi kinh nghiệm ôn thi cùng thầy cô và bạn bè.</p>
                </div>

                <div class="w-full lg:w-72 shrink-0">
                  <div class="relative">
                    <svg class="pointer-events-none w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
                    <input type="text" id="forumSearchInput" value="${esc(state.forumFilter.search)}" placeholder="Tìm tiêu đề, môn học, tác giả..." class="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white/95 text-slate-900 placeholder:text-slate-500 text-xs sm:text-sm outline-none shadow-sm focus:ring-2 focus:ring-sky-300" />
                  </div>
                </div>
              </div>
            </section>

            <!-- 2-Column Community Layout -->
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <!-- Main Feed Column -->
              <div class="lg:col-span-8 space-y-4">
                <!-- Structured Post Composer -->
                <section class="glass-panel rounded-2xl p-4 sm:p-5 border border-sky-200/80 dark:border-slate-800 shadow-xs">
                  ${state.user ? `
                    <form id="forumPostForm" class="space-y-3">
                      <div class="flex items-start gap-3">
                        ${getMemberAvatar(state.user.id, state.user.name, 'w-10 h-10 text-sm')}
                        <div class="flex-1 min-w-0 space-y-2.5">
                          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <input type="text" id="fPostTitle" maxlength="140" placeholder="Tiêu đề ngắn (tùy chọn, VD: Xin cách giải nhanh câu tích phân lớp 12)" class="sm:col-span-8 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/80 focus:bg-white dark:focus:bg-slate-800 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15" />
                            <select id="fPostSubject" class="sm:col-span-4 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-sky-50/70 dark:bg-slate-800 text-xs font-bold text-sky-900 dark:text-sky-200 outline-none focus:border-sky-500">
                              ${FORUM_SUBJECTS.map(s => `<option value="${esc(s)}">Môn: ${esc(s)}</option>`).join('')}
                            </select>
                          </div>

                          <textarea id="fPostContent" required rows="3" placeholder="Mô tả chi tiết câu hỏi, lời giải muốn trao đổi hoặc dán ảnh trực tiếp (Ctrl+V)..." class="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/80 focus:bg-white dark:focus:bg-slate-800 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"></textarea>

                          ${state.forumDraftImage ? `
                            <div class="relative inline-block">
                              <img src="${state.forumDraftImage}" alt="Ảnh đính kèm" class="max-h-44 rounded-xl border border-sky-200 dark:border-slate-700 bg-white p-1 object-contain shadow-xs" />
                              <button type="button" id="removeForumImgBtn" class="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow">✕</button>
                            </div>
                          ` : ''}

                          ${state.forumDraftFile ? `
                            <div class="p-2.5 rounded-xl bg-indigo-50/80 dark:bg-slate-800 border border-indigo-200/80 dark:border-slate-700 flex items-center justify-between gap-2">
                              <div class="flex items-center gap-2 min-w-0 text-xs">
                                <span>📎</span>
                                <span class="font-bold text-slate-800 dark:text-slate-100 truncate">${esc(state.forumDraftFile.name)}</span>
                                <span class="text-[11px] text-slate-500 shrink-0">(${formatFileSize(state.forumDraftFile.size)})</span>
                              </div>
                              <button type="button" id="removeForumFileBtn" class="text-[11px] font-bold text-rose-600 hover:underline shrink-0">✕ Xóa file</button>
                            </div>
                          ` : ''}

                          <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div class="flex flex-wrap items-center gap-1.5">
                              <select id="fPostTag" class="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none">
                                <option value="Hỏi bài tập">Hỏi bài tập</option>
                                <option value="Chia sẻ tài liệu">Chia sẻ tài liệu</option>
                                <option value="Góc ôn thi THPT">Góc ôn thi THPT</option>
                                <option value="Trò chuyện chung">Trò chuyện chung</option>
                              </select>
                              <label for="forumImgFileInput" class="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-sky-50 dark:bg-slate-800 border border-sky-200 dark:border-slate-700 text-sky-800 dark:text-sky-300 text-xs font-bold hover:bg-sky-100 transition-colors">
                                <span>Ảnh</span>
                              </label>
                              <input type="file" id="forumImgFileInput" accept="image/*" class="hidden" />
                              <label for="forumAttachFileInput" class="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 dark:bg-slate-800 border border-indigo-200 dark:border-slate-700 text-indigo-800 dark:text-indigo-300 text-xs font-bold hover:bg-indigo-100 transition-colors">
                                <span>File</span>
                              </label>
                              <input type="file" id="forumAttachFileInput" accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip" class="hidden" />
                              <div class="hidden sm:flex items-center gap-1">
                                ${['x²', '√', 'π', '∫', 'Δ', '→', '≤', '≥'].map(sym => `<button type="button" data-fsym="${sym}" class="forum-sym-btn px-1.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-sky-800 dark:text-sky-300 font-mono text-[11px] font-bold hover:bg-sky-100">${sym}</button>`).join('')}
                              </div>
                            </div>
                            <button type="submit" class="px-5 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-blue-700 hover:from-sky-500 hover:to-blue-600 text-white font-bold text-xs sm:text-sm shadow-sm transition-all">
                              Đăng bài viết
                            </button>
                          </div>
                        </div>
                      </div>
                    </form>
                  ` : `
                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-1">
                      <div class="space-y-0.5">
                        <div class="font-bold text-sm text-slate-900 dark:text-white">Tham gia thảo luận cùng cộng đồng DKSCHOOL</div>
                        <p class="text-xs text-slate-600 dark:text-slate-300">Đăng nhập để đặt câu hỏi kèm ảnh/tài liệu, bình chọn lời giải hay và lưu bài viết hữu ích.</p>
                      </div>
                      <button type="button" id="forumLoginPromptBtn" class="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs sm:text-sm shrink-0">Đăng nhập ngay</button>
                    </div>
                  `}
                </section>

                <!-- Filter & Sort Toolbar -->
                <div class="glass-panel rounded-2xl p-3 border border-sky-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
                  <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar lg:hidden">
                    ${categoryList.map(t => `
                      <button type="button" data-ftag="${t.id}" class="f-tag-btn shrink-0 px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${
                        tagF === t.id
                          ? 'bg-sky-600 text-white shadow-xs'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-sky-50'
                      }">${t.label} (${t.count})</button>
                    `).join('')}
                  </div>

                  <div class="flex items-center gap-2 flex-wrap w-full lg:w-auto justify-between lg:justify-start">
                    <select id="forumSubjectFilter" class="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 outline-none focus:border-sky-500">
                      <option value="all"${subjF === 'all' ? ' selected' : ''}>Tất cả môn học</option>
                      ${FORUM_SUBJECTS.map(s => `<option value="${esc(s)}"${subjF === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}
                    </select>

                    <div class="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-bold">
                      <button type="button" data-fsort="newest" class="f-sort-btn px-2.5 py-1 rounded-lg transition-colors ${sortF === 'newest' ? 'bg-white dark:bg-sky-600 text-sky-700 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-300'}">Mới nhất</button>
                      <button type="button" data-fsort="popular" class="f-sort-btn px-2.5 py-1 rounded-lg transition-colors ${sortF === 'popular' ? 'bg-white dark:bg-sky-600 text-sky-700 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-300'}">Nổi bật</button>
                      <button type="button" data-fsort="unsolved" class="f-sort-btn px-2.5 py-1 rounded-lg transition-colors ${sortF === 'unsolved' ? 'bg-white dark:bg-sky-600 text-sky-700 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-300'}">Chưa giải đáp</button>
                    </div>
                  </div>
                </div>

                <!-- Posts Feed -->
                ${filtered.length === 0 ? `
                  <section class="glass-panel rounded-3xl p-10 text-center border border-sky-100 dark:border-slate-800 space-y-2.5">
                    <div class="w-12 h-12 mx-auto rounded-2xl bg-sky-50 dark:bg-slate-800 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                      <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"/></svg>
                    </div>
                    <h2 class="text-base font-extrabold text-slate-900 dark:text-white">
                      ${state.forumPosts.length === 0 ? 'Diễn đàn chưa có bài viết nào' : 'Không tìm thấy bài viết phù hợp'}
                    </h2>
                    <p class="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                      ${state.forumPosts.length === 0 ? 'Hãy đăng câu hỏi bài tập hoặc chia sẻ tài liệu đầu tiên ở khung phía trên để mở đầu thảo luận.' : 'Thử chuyển sang mục Tất cả bài viết hoặc đổi bộ lọc môn học / từ khóa tìm kiếm.'}
                    </p>
                  </section>
                ` : `
                  <div class="space-y-4">
                    ${filtered.map(p => {
                      const userId = state.user ? state.user.id : null;
                      const liked = userId && (p.likes || []).includes(userId);
                      const isSaved = bookmarks.includes(p.id);
                      const canDeletePost = Boolean(state.user && (state.user.role === 'admin' || p.authorId === state.user.id));
                      const canManageSolved = Boolean(state.user && (canAccessTeacher() || p.authorId === state.user.id));
                      const canPinPost = canAccessTeacher();
                      const sortedComments = [...(p.comments || [])].sort((a, b) => (b.id === p.bestCommentId ? 1 : 0) - (a.id === p.bestCommentId ? 1 : 0));

                      return `
                        <article class="glass-panel rounded-2xl p-5 border ${p.pinned ? 'border-sky-400 dark:border-sky-500 ring-1 ring-sky-200 dark:ring-sky-900' : (p.solved ? 'border-emerald-200 dark:border-emerald-900/70' : 'border-sky-100 dark:border-slate-800')} space-y-3.5 shadow-xs">
                          <!-- Post Header -->
                          <div class="flex flex-wrap items-start justify-between gap-2">
                            <div class="flex items-center gap-3 min-w-0">
                              ${getMemberAvatar(p.authorId, p.authorName, 'w-10 h-10 text-sm')}
                              <div class="min-w-0">
                                <div class="flex flex-wrap items-center gap-1.5">
                                  <span class="font-bold text-sm text-slate-900 dark:text-white">${esc(p.authorName)}</span>
                                  ${roleTag(p.authorRole)}
                                  ${p.pinned ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-600 text-white">Đã ghim</span>' : ''}
                                  ${p.solved ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300">✓ Đã giải đáp</span>' : ''}
                                </div>
                                <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                  <span>${esc(p.createdAt)}</span>
                                  ${p.subject && p.subject !== 'Chung' ? `<span>·</span><span class="font-bold text-sky-700 dark:text-sky-300">${esc(p.subject)}</span>` : ''}
                                  ${p.tag ? `<span>·</span><span class="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">${esc(p.tag)}</span>` : ''}
                                </div>
                              </div>
                            </div>

                            <div class="flex items-center gap-2.5 text-xs font-bold shrink-0">
                              ${canManageSolved ? `<button type="button" data-solve-post="${p.id}" class="solve-post-btn ${p.solved ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400 hover:text-emerald-600'} hover:underline">${p.solved ? 'Mở lại' : 'Đánh dấu đã giải'}</button>` : ''}
                              ${canPinPost ? `<button type="button" data-pin-post="${p.id}" class="pin-post-btn text-sky-800 dark:text-sky-300 hover:underline">${p.pinned ? 'Bỏ ghim' : 'Ghim'}</button>` : ''}
                              ${canDeletePost ? `<button type="button" data-del-post="${p.id}" class="del-post-btn text-rose-600 hover:underline">Xóa</button>` : ''}
                            </div>
                          </div>

                          <!-- Post Body -->
                          <div class="sm:pl-12 space-y-2.5">
                            ${p.title ? `<h3 class="text-base font-extrabold text-slate-900 dark:text-white leading-snug">${esc(p.title)}</h3>` : ''}
                            <div class="text-sm text-slate-800 dark:text-slate-100 whitespace-pre-line leading-relaxed">${esc(p.content)}</div>

                            ${p.image ? `
                              <div class="flex justify-center pt-1">
                                <button type="button" data-zoom-img="${p.image}" class="zoom-img-btn rounded-2xl border border-sky-200 dark:border-slate-700 bg-white p-2 hover:border-sky-400 shadow-xs">
                                  <img src="${p.image}" alt="Hình bài đăng diễn đàn" class="mx-auto block max-h-72 max-w-full h-auto object-contain rounded-lg" />
                                </button>
                              </div>
                            ` : ''}

                            ${renderExplainFileCard(p.file)}
                          </div>

                          <!-- Action Bar -->
                          <div class="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-xs font-bold sm:pl-12">
                            <div class="flex items-center gap-2">
                              <button type="button" data-like-post="${p.id}" class="like-post-btn flex items-center gap-1.5 px-3 py-1.5 rounded-xl transition-colors ${liked ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600' : 'text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800'}">
                                <span>${liked ? '♥' : '♡'}</span>
                                <span>Hữu ích (${(p.likes || []).length})</span>
                              </button>
                              <span class="px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">${(p.comments || []).length} phản hồi</span>
                            </div>

                            <button type="button" data-save-post="${p.id}" class="save-post-btn px-3 py-1.5 rounded-xl transition-colors ${isSaved ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'}">
                              ${isSaved ? '★ Đã lưu' : '☆ Lưu bài'}
                            </button>
                          </div>

                          <!-- Replies Thread -->
                          <div class="space-y-2.5 sm:pl-12">
                            ${sortedComments.map(c => {
                              const isBest = p.bestCommentId && p.bestCommentId === c.id;
                              return `
                                <div class="p-3.5 rounded-xl border space-y-1.5 ${isBest ? 'bg-emerald-50/80 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-800' : 'bg-sky-50/50 dark:bg-slate-800/70 border-sky-100 dark:border-slate-700'}">
                                  <div class="flex flex-wrap items-center justify-between gap-2">
                                    <div class="flex items-center gap-2 text-xs min-w-0">
                                      ${getMemberAvatar(c.authorId, c.authorName, 'w-6 h-6 text-[10px]')}
                                      <strong class="text-slate-900 dark:text-white">${esc(c.authorName)}</strong>
                                      ${roleTag(c.authorRole)}
                                      ${isBest ? '<span class="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-600 text-white">✓ Lời giải hay nhất</span>' : ''}
                                      <span class="text-[11px] text-slate-500 dark:text-slate-400">· ${esc(c.createdAt)}</span>
                                    </div>
                                    <div class="flex items-center gap-2.5 shrink-0">
                                      ${canManageSolved ? `<button type="button" data-best-cmt="${p.id}::${c.id}" class="best-cmt-btn text-[11px] font-bold ${isBest ? 'text-emerald-700 dark:text-emerald-300' : 'text-sky-700 dark:text-sky-300'} hover:underline">${isBest ? 'Bỏ chọn hay nhất' : 'Chọn hay nhất'}</button>` : ''}
                                      ${(state.user && (state.user.role === 'admin' || c.authorId === state.user.id)) ? `<button type="button" data-del-cmt="${p.id}::${c.id}" class="del-cmt-btn text-[11px] font-bold text-rose-600 hover:underline">Xóa</button>` : ''}
                                    </div>
                                  </div>
                                  <p class="text-xs sm:text-sm text-slate-800 dark:text-slate-200 whitespace-pre-line pl-8 leading-relaxed">${esc(c.text)}</p>
                                </div>
                              `;
                            }).join('')}

                            <form data-reply-post="${p.id}" class="reply-post-form flex gap-2 pt-1">
                              <input type="text" required placeholder="${state.user ? 'Viết phản hồi hoặc lời giải chi tiết...' : 'Đăng nhập để tham gia thảo luận...'}" class="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15" />
                              <button type="submit" class="px-4 py-2 rounded-xl bg-knavy hover:bg-slate-800 text-white text-xs font-bold shrink-0 transition-colors">Trả lời</button>
                            </form>
                          </div>
                        </article>
                      `;
                    }).join('')}
                  </div>
                `}
              </div>

              <!-- Right Community Sidebar (Desktop) -->
              <aside class="lg:col-span-4 space-y-4 lg:sticky lg:top-20">
                <!-- Categories Card -->
                <section class="hidden lg:block glass-panel rounded-2xl p-4 border border-sky-100 dark:border-slate-800 space-y-2.5">
                  <h2 class="text-xs font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300 px-1">Chuyên mục thảo luận</h2>
                  <div class="space-y-1">
                    ${categoryList.map(t => `
                      <button type="button" data-ftag="${t.id}" class="f-tag-btn w-full px-3 py-2 rounded-xl flex items-center justify-between text-xs font-bold transition-colors ${
                        tagF === t.id
                          ? 'bg-sky-600 text-white shadow-xs'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-sky-50 dark:hover:bg-slate-800'
                      }">
                        <span>${t.label}</span>
                        <span class="font-mono text-[11px] px-2 py-0.5 rounded-full ${tagF === t.id ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}">${t.count}</span>
                      </button>
                    `).join('')}
                  </div>
                </section>

                <!-- Active Contributors Card -->
                <section class="glass-panel rounded-2xl p-4 border border-sky-100 dark:border-slate-800 space-y-3">
                  <h2 class="text-xs font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">Thành viên tích cực</h2>
                  ${topContributors.length === 0 ? `
                    <p class="text-xs text-slate-500 dark:text-slate-400">Chưa có hoạt động nào. Hãy là người đầu tiên đóng góp câu hỏi hoặc lời giải!</p>
                  ` : `
                    <div class="space-y-2.5">
                      ${topContributors.map((m, idx) => `
                        <div class="flex items-center justify-between gap-2.5">
                          <div class="flex items-center gap-2.5 min-w-0">
                            <span class="w-5 text-center font-mono text-xs font-extrabold ${idx === 0 ? 'text-amber-500' : 'text-slate-400'}">#${idx + 1}</span>
                            ${getMemberAvatar(m.id, m.name, 'w-8 h-8 text-xs')}
                            <div class="min-w-0">
                              <div class="text-xs font-bold text-slate-900 dark:text-white truncate">${esc(m.name)}</div>
                              <div class="text-[10px] text-slate-500 dark:text-slate-400">${m.posts} bài · ${m.replies} phản hồi</div>
                            </div>
                          </div>
                          ${roleTag(m.role)}
                        </div>
                      `).join('')}
                    </div>
                  `}
                </section>

                <!-- Community Guidelines Card -->
                <section class="glass-panel rounded-2xl p-4 border border-sky-100 dark:border-slate-800 bg-sky-50/50 dark:bg-slate-900/70 space-y-2">
                  <h2 class="text-xs font-extrabold uppercase tracking-wider text-sky-900 dark:text-sky-300">Quy tắc Diễn đàn</h2>
                  <ul class="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    <li>• Ghi rõ môn học và đính kèm ảnh đề sắc nét để nhận lời giải nhanh nhất.</li>
                    <li>• Tác giả câu hỏi hoặc thầy cô có thể bấm <strong>Chọn hay nhất</strong> để ghim lời giải chuẩn.</li>
                    <li>• Trao đổi văn minh, tôn trọng và không phát tán đề đang mở chế độ Thi thật.</li>
                  </ul>
                </section>
              </aside>
            </div>
          </div>
        `;

        const loginBtn = document.getElementById('forumLoginPromptBtn');
        if (loginBtn) loginBtn.addEventListener('click', () => openAuthModal('login'));

        const snapComposer = () => ({
          title: document.getElementById('fPostTitle')?.value || '',
          subject: document.getElementById('fPostSubject')?.value || 'Chung',
          tag: document.getElementById('fPostTag')?.value || 'Hỏi bài tập',
          content: document.getElementById('fPostContent')?.value || ''
        });
        const restoreComposer = (s) => {
          if (!s) return;
          if (document.getElementById('fPostTitle')) document.getElementById('fPostTitle').value = s.title;
          if (document.getElementById('fPostSubject')) document.getElementById('fPostSubject').value = s.subject;
          if (document.getElementById('fPostTag')) document.getElementById('fPostTag').value = s.tag;
          if (document.getElementById('fPostContent')) document.getElementById('fPostContent').value = s.content;
        };

        const fImgInp = document.getElementById('forumImgFileInput');
        if (fImgInp) {
          fImgInp.addEventListener('change', e => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            const snap = snapComposer();
            compressImageFile(file, dataUrl => {
              state.forumDraftImage = dataUrl;
              renderForum(root);
              restoreComposer(snap);
            });
          });
        }
        const rmFImg = document.getElementById('removeForumImgBtn');
        if (rmFImg) {
          rmFImg.addEventListener('click', () => {
            const snap = snapComposer();
            state.forumDraftImage = '';
            renderForum(root);
            restoreComposer(snap);
          });
        }

        const fFileInp = document.getElementById('forumAttachFileInput');
        if (fFileInp) {
          fFileInp.addEventListener('change', e => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            if (file.size > 2 * 1024 * 1024) {
              showToast('File đính kèm vượt quá 2MB. Vui lòng chọn file gọn hơn.', 'warn');
              e.target.value = '';
              return;
            }
            const snap = snapComposer();
            const reader = new FileReader();
            reader.onload = () => {
              state.forumDraftFile = {
                name: file.name,
                size: file.size,
                type: file.type || 'application/octet-stream',
                dataUrl: reader.result
              };
              renderForum(root);
              restoreComposer(snap);
            };
            reader.readAsDataURL(file);
          });
        }
        const rmFFile = document.getElementById('removeForumFileBtn');
        if (rmFFile) {
          rmFFile.addEventListener('click', () => {
            const snap = snapComposer();
            state.forumDraftFile = null;
            renderForum(root);
            restoreComposer(snap);
          });
        }

        const fTaPaste = document.getElementById('fPostContent');
        if (fTaPaste) {
          fTaPaste.addEventListener('paste', e => {
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (let i = 0; i < items.length; i++) {
              if (items[i].type.indexOf('image') !== -1) {
                e.preventDefault();
                const file = items[i].getAsFile();
                const snap = snapComposer();
                compressImageFile(file, dataUrl => {
                  state.forumDraftImage = dataUrl;
                  showToast('Đã dán ảnh vào bài viết!', 'success');
                  renderForum(root);
                  restoreComposer(snap);
                });
                break;
              }
            }
          });
        }

        root.querySelectorAll('.forum-sym-btn').forEach(btn => btn.addEventListener('click', () => {
          const ta = document.getElementById('fPostContent');
          if (!ta) return;
          const start = ta.selectionStart || ta.value.length;
          ta.value = ta.value.slice(0, start) + btn.dataset.fsym + ta.value.slice(start);
          ta.focus();
        }));

        const postForm = document.getElementById('forumPostForm');
        if (postForm) {
          postForm.addEventListener('submit', e => {
            e.preventDefault();
            if (!state.user) { openAuthModal('login'); return; }
            const content = document.getElementById('fPostContent').value.trim();
            if (!content) return;
            const newPost = {
              id: 'post-' + Date.now(),
              title: (document.getElementById('fPostTitle')?.value || '').trim(),
              subject: document.getElementById('fPostSubject')?.value || 'Chung',
              content,
              image: state.forumDraftImage || '',
              file: state.forumDraftFile || null,
              tag: document.getElementById('fPostTag').value,
              authorId: state.user.id,
              authorName: state.user.name,
              authorRole: state.user.role,
              createdAt: new Date().toLocaleString('vi-VN'),
              createdTs: Date.now(),
              pinned: false,
              solved: false,
              bestCommentId: '',
              likes: [],
              comments: []
            };
            state.forumPosts.unshift(newPost);
            state.forumDraftImage = '';
            state.forumDraftFile = null;
            safeSet(STORAGE_KEYS.FORUM, state.forumPosts);
            syncCloudForumSave(newPost);
            showToast('Đã đăng bài viết lên Diễn đàn DKSCHOOL!', 'success');
            renderForum(root);
          });
        }

        const fSearch = document.getElementById('forumSearchInput');
        if (fSearch) {
          fSearch.addEventListener('input', e => {
            state.forumFilter.search = e.target.value;
            renderForum(root);
            const again = document.getElementById('forumSearchInput');
            if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
          });
        }

        const subjSel = document.getElementById('forumSubjectFilter');
        if (subjSel) {
          subjSel.addEventListener('change', e => {
            state.forumFilter.subject = e.target.value;
            renderForum(root);
          });
        }

        root.querySelectorAll('.f-tag-btn').forEach(btn => btn.addEventListener('click', () => {
          state.forumFilter.tag = btn.dataset.ftag;
          renderForum(root);
        }));
        root.querySelectorAll('.f-sort-btn').forEach(btn => btn.addEventListener('click', () => {
          state.forumFilter.sort = btn.dataset.fsort;
          renderForum(root);
        }));
        root.querySelectorAll('.zoom-img-btn').forEach(btn => btn.addEventListener('click', () => openImageLightbox(btn.dataset.zoomImg)));

        root.querySelectorAll('.like-post-btn').forEach(btn => btn.addEventListener('click', () => {
          if (!state.user) { showToast('Vui lòng đăng nhập để tương tác.', 'info'); openAuthModal('login'); return; }
          const post = state.forumPosts.find(p => p.id === btn.dataset.likePost);
          if (!post) return;
          post.likes = post.likes || [];
          if (post.likes.includes(state.user.id)) post.likes = post.likes.filter(id => id !== state.user.id);
          else post.likes.push(state.user.id);
          safeSet(STORAGE_KEYS.FORUM, state.forumPosts);
          syncCloudForumSave(post);
          renderForum(root);
        }));

        root.querySelectorAll('.save-post-btn').forEach(btn => btn.addEventListener('click', () => {
          const pid = btn.dataset.savePost;
          state.forumBookmarks = Array.isArray(state.forumBookmarks) ? state.forumBookmarks : [];
          if (state.forumBookmarks.includes(pid)) {
            state.forumBookmarks = state.forumBookmarks.filter(id => id !== pid);
            showToast('Đã bỏ lưu bài viết.', 'info');
          } else {
            state.forumBookmarks.unshift(pid);
            showToast('Đã lưu bài viết vào danh sách cá nhân!', 'success');
          }
          safeSet('dkschool_forum_bookmarks_v1', state.forumBookmarks);
          renderForum(root);
        }));

        root.querySelectorAll('.solve-post-btn').forEach(btn => btn.addEventListener('click', () => {
          const post = state.forumPosts.find(p => p.id === btn.dataset.solvePost);
          if (!post || !state.user || (!canAccessTeacher() && post.authorId !== state.user.id)) return;
          post.solved = !post.solved;
          safeSet(STORAGE_KEYS.FORUM, state.forumPosts);
          syncCloudForumSave(post);
          showToast(post.solved ? 'Đã đánh dấu bài viết là Đã giải đáp!' : 'Đã mở lại trạng thái câu hỏi.', 'success');
          renderForum(root);
        }));

        root.querySelectorAll('.best-cmt-btn').forEach(btn => btn.addEventListener('click', () => {
          const [pid, cid] = btn.dataset.bestCmt.split('::');
          const post = state.forumPosts.find(p => p.id === pid);
          if (!post || !state.user || (!canAccessTeacher() && post.authorId !== state.user.id)) return;
          if (post.bestCommentId === cid) {
            post.bestCommentId = '';
          } else {
            post.bestCommentId = cid;
            post.solved = true;
          }
          safeSet(STORAGE_KEYS.FORUM, state.forumPosts);
          syncCloudForumSave(post);
          renderForum(root);
        }));

        root.querySelectorAll('.pin-post-btn').forEach(btn => btn.addEventListener('click', () => {
          if (!canAccessTeacher()) return;
          const post = state.forumPosts.find(p => p.id === btn.dataset.pinPost);
          if (post) {
            post.pinned = !post.pinned;
            safeSet(STORAGE_KEYS.FORUM, state.forumPosts);
            syncCloudForumSave(post);
            renderForum(root);
          }
        }));

        root.querySelectorAll('.del-post-btn').forEach(btn => btn.addEventListener('click', () => {
          const targetPost = state.forumPosts.find(p => p.id === btn.dataset.delPost);
          if (!targetPost || !state.user || (state.user.role !== 'admin' && targetPost.authorId !== state.user.id)) return;
          openConfirm('Xóa bài viết này?', 'Bài viết cùng toàn bộ phản hồi bên dưới sẽ bị xóa khỏi diễn đàn.', () => {
            state.forumPosts = state.forumPosts.filter(p => p.id !== btn.dataset.delPost);
            safeSet(STORAGE_KEYS.FORUM, state.forumPosts);
            syncCloudForumDelete(btn.dataset.delPost);
            showToast('Đã xóa bài viết.', 'info');
            renderForum(root);
          });
        }));

        root.querySelectorAll('.del-cmt-btn').forEach(btn => btn.addEventListener('click', () => {
          const [pid, cid] = btn.dataset.delCmt.split('::');
          const post = state.forumPosts.find(p => p.id === pid);
          if (!post || !state.user) return;
          const targetCmt = (post.comments || []).find(c => c.id === cid);
          if (!targetCmt || (state.user.role !== 'admin' && targetCmt.authorId !== state.user.id)) return;
          post.comments = (post.comments || []).filter(c => c.id !== cid);
          if (post.bestCommentId === cid) post.bestCommentId = '';
          safeSet(STORAGE_KEYS.FORUM, state.forumPosts);
          syncCloudForumSave(post);
          renderForum(root);
        }));

        root.querySelectorAll('.reply-post-form').forEach(form => form.addEventListener('submit', e => {
          e.preventDefault();
          if (!state.user) { showToast('Vui lòng đăng nhập để trả lời.', 'info'); openAuthModal('login'); return; }
          const inp = form.querySelector('input');
          const text = inp.value.trim();
          if (!text) return;
          const post = state.forumPosts.find(p => p.id === form.dataset.replyPost);
          if (!post) return;
          post.comments = post.comments || [];
          post.comments.push({
            id: 'cmt-' + Date.now(),
            authorId: state.user.id,
            authorName: state.user.name,
            authorRole: state.user.role,
            text,
            createdAt: new Date().toLocaleString('vi-VN')
          });
          safeSet(STORAGE_KEYS.FORUM, state.forumPosts);
          syncCloudForumSave(post);
          renderForum(root);
        }));
      }

      // =========================================================
      // 11. VIEW 6: THÔNG TIN CÁC KỲ THI (BỐ CỤC MASTER-DETAIL GỌN SẠCH)
      // =========================================================
      const EXAM_INFO_LIST = [
        {
          id: 'thpt',
          shortName: 'Tốt nghiệp THPT',
          subTag: 'Bộ GD&ĐT',
          name: 'Kỳ thi Tốt nghiệp THPT (Chương trình GDPT 2018)',
          org: 'Bộ Giáo dục và Đào tạo · Thông tư 24/2024/TT-BGDĐT',
          gradeTarget: '12',
          termTarget: 'thpt',
          mode: 'Thi trên giấy (4 môn)',
          scale: '10 điểm / môn',
          duration: 'Văn 120p · Toán 90p · Môn khác 50p',
          fee: 'Miễn phí (HS lớp 12)',
          feeNote: 'Học sinh đang học lớp 12 THPT được miễn lệ phí đăng ký dự thi theo quy định của Bộ GD&ĐT.',
          highlight: 'Bắt buộc xét tốt nghiệp; kết hợp 50% điểm thi + 50% học bạ 3 năm (hệ số 1–2–3).',
          subjects: ['Toán (Bắt buộc)', 'Ngữ văn (Bắt buộc)', 'Vật lí', 'Hóa học', 'Sinh học', 'Tiếng Anh', 'Lịch sử', 'Địa lí', 'Tin học', 'GDKT & PL', 'Công nghệ'],
          structureRows: [
            { part: 'Ngữ văn (120 phút)', detail: '100% Tự luận: Đọc hiểu (4,0đ) + Làm văn (NLXH 2,0đ + NLVH 4,0đ)' },
            { part: 'Toán học (90 phút)', detail: '12 TN (0,25đ) + 4 Đúng/Sai (1,0đ) + 6 Trả lời ngắn (0,5đ)' },
            { part: 'Lý, Hóa, Sinh, Địa (50 phút)', detail: '18 TN (0,25đ) + 4 Đúng/Sai (1,0đ) + 6 Trả lời ngắn (0,25đ)' },
            { part: 'Sử, GDKT&PL, Tin, CN (50 phút)', detail: '24 TN (0,25đ) + 4 Đúng/Sai (1,0đ) — Không có Trả lời ngắn' },
            { part: 'Tiếng Anh (50 phút)', detail: '40 câu Trắc nghiệm 4 lựa chọn (0,25đ/câu = 10,0đ)' }
          ],
          scoringPoints: [
            'Phần I (TN 4 lựa chọn): 0,25đ/câu đúng. Phần II (Đúng/Sai 4 ý): đúng 1/2/3/4 ý lần lượt đạt 0,1 / 0,25 / 0,5 / 1,0đ.',
            'Phần III (Trả lời ngắn): Toán 0,5đ/câu; Vật lí, Hóa học, Sinh học, Địa lí 0,25đ/câu.',
            'Xét Tốt nghiệp (Thông tư 24/2024): 50% điểm thi 4 môn + 50% ĐTB 3 năm (Lớp 10×1 + Lớp 11×2 + Lớp 12×3)/6. Đậu khi ĐXTN ≥ 5,00 và không môn nào ≤ 1,00.'
          ],
          sources: [
            { label: 'Cấu trúc đề THPT từ 2025 (Chính phủ)', url: 'https://xaydungchinhsach.chinhphu.vn/cau-truc-de-thi-tot-nghiep-thpt-tu-nam-2025-119240308200554932.htm' },
            { label: 'Thông tư 24/2024/TT-BGDĐT (Quy chế mới)', url: 'https://xaydungchinhsach.chinhphu.vn/toan-van-thong-tu-24-2024-tt-bgddt-ban-hanh-quy-che-thi-tot-nghiep-thpt-119250109172801928.htm' }
          ]
        },
        {
          id: 'vsat',
          shortName: 'V-SAT',
          subTag: 'Thi trên máy tính',
          name: 'Kỳ thi V-SAT (Đánh giá đầu vào Đại học)',
          org: 'Trung tâm Khảo thí Quốc gia & các trường ĐH phối hợp',
          gradeTarget: 'rieng',
          termTarget: 'vsat',
          mode: 'Trên máy tính',
          scale: '150 điểm / môn',
          duration: 'Toán, Văn: 90 phút · 6 môn khác: 60 phút',
          fee: '150.000đ/môn · Ngữ văn 220.000đ',
          feeNote: 'Mức thu năm 2026 tại các điểm thi (ĐH Cần Thơ, ĐH Thái Nguyên…): 150.000đ/môn cho 7 môn trắc nghiệm, riêng Ngữ văn 220.000đ/môn; lệ phí đã nộp không hoàn lại.',
          highlight: 'Thi nhiều đợt, chọn điểm cao nhất từng môn; có dạng Ghép hợp 4 cặp đặc trưng.',
          subjects: ['Toán học', 'Ngữ văn', 'Tiếng Anh', 'Vật lí', 'Hóa học', 'Sinh học', 'Lịch sử', 'Địa lí'],
          structureRows: [
            { part: 'Đúng / Sai (4 tiểu mục)', detail: 'Đúng 1/4 = 1đ · 2/4 = 2đ · 3/4 = 3đ · 4/4 = 6đ' },
            { part: 'Trắc nghiệm 4 lựa chọn', detail: 'Chọn 1 đáp án đúng: 6đ / câu' },
            { part: 'Ghép hợp (Matching 4 cặp)', detail: 'Nối 4 ý Cột I – Cột II: 1,5đ / cặp đúng (tối đa 6đ)' },
            { part: 'Trả lời ngắn & Viết luận Văn', detail: 'Trả lời ngắn: 6đ / câu · Viết luận Ngữ văn: tối đa 30/150đ' }
          ],
          scoringPoints: [
            'Mỗi môn độc lập chấm tối đa 150 điểm thô và chuẩn hóa theo mô hình lý thuyết ứng đáp câu hỏi (IRT).',
            'Tổ hợp xét tuyển 3 môn đạt tối đa 450 điểm hoặc quy đổi tương đương sang thang điểm THPT theo đề án từng trường.',
            'Thí sinh được dự thi nhiều đợt trong năm và dùng điểm cao nhất của từng môn để xét tuyển.'
          ],
          sources: [
            { label: 'Cách tính điểm V-SAT chính thức', url: 'https://www.v-sat.edu.vn/ky-thi-v-sat/cach-tinh-diem-vsat-diem-tho-diem-nang-luc' },
            { label: 'Lịch & Lệ phí V-SAT 2026 (ĐH Cần Thơ)', url: 'https://tuyensinh.ctu.edu.vn/chuong-trinh-dai-tra/177-thong-tin/1127-lich-to-chuc-ky-thi-vsat-nam-2026.html' }
          ]
        },
        {
          id: 'hsca',
          shortName: 'H-SCA',
          subTag: 'ĐH Sư phạm TP.HCM',
          name: 'Kỳ thi ĐGNL Chuyên biệt H-SCA',
          org: 'Trường Đại học Sư phạm TP.HCM (HCMUE)',
          gradeTarget: 'rieng',
          termTarget: 'hsca',
          mode: 'Trên máy tính',
          scale: '10 điểm / môn',
          duration: '90 phút / môn (Anh 180 phút)',
          fee: '300k/môn · Văn 400k · Anh 700k',
          feeNote: 'Lệ phí năm 2026: Toán, Lý, Hóa, Sinh 300.000đ/lượt; Ngữ văn 400.000đ/lượt; Tiếng Anh (4 kỹ năng Nghe–Nói–Đọc–Viết) 700.000đ/lượt.',
          highlight: 'Chỉ cần thi 1 môn chính (nhân hệ số) kết hợp học bạ 2 môn còn lại xét vào HCMUE.',
          subjects: ['Toán học', 'Ngữ văn', 'Tiếng Anh', 'Vật lí', 'Hóa học', 'Sinh học'],
          structureRows: [
            { part: 'Toán, Lý, Hóa, Sinh (90 phút)', detail: '40 câu: 20 TN 1 đáp án + 5 TN nhiều đáp án đúng + 5 câu ngữ liệu + 10 câu điền đáp số' },
            { part: 'Ngữ văn (90 phút)', detail: '20 câu TN đọc hiểu (4,0đ) + 1 bài viết Nghị luận xã hội (6,0đ)' },
            { part: 'Tiếng Anh (180 phút)', detail: 'Đánh giá đủ 4 kỹ năng Nghe – Nói – Đọc – Viết theo khung bậc 3–5' }
          ],
          scoringPoints: [
            'Thi độc lập từng môn theo ngành xét tuyển, chấm theo thang điểm 10,0.',
            'Thí sinh chỉ cần thi môn chính trong tổ hợp xét tuyển kết hợp điểm học bạ THPT 2 môn còn lại.',
            'Kết quả được công nhận tại Trường ĐH Sư phạm TP.HCM và nhiều trường đại học liên kết.'
          ],
          sources: [
            { label: 'Cổng đăng ký H-SCA (HCMUE)', url: 'https://dkdgnl.hcmue.edu.vn/' },
            { label: 'Cấu trúc đề H-SCA (SCA Edu)', url: 'https://hsca.edu.vn/tin-tuc/cau-truc-de-thi-dgnl-chuyen-biet-dai-hoc-su-pham-tp-hcm-h-sca-mon-toan' }
          ]
        },
        {
          id: 'vact',
          shortName: 'V-ACT',
          subTag: 'ĐHQG TP.HCM',
          name: 'Kỳ thi Đánh giá Năng lực V-ACT',
          org: 'Đại học Quốc gia TP.HCM (2 đợt / năm)',
          gradeTarget: 'rieng',
          termTarget: 'vact',
          mode: 'Trên giấy (1 bài)',
          scale: '1.200 điểm',
          duration: '150 phút (120 câu TN)',
          fee: '360.000đ / lượt thi',
          feeNote: 'Lệ phí năm 2026 của ĐHQG TP.HCM cho mỗi đợt đăng ký dự thi; lệ phí đã nộp không hoàn trả trong mọi trường hợp.',
          highlight: 'Hơn 100 trường ĐH/CĐ sử dụng; chỉ cần làm 1 bài thi tổng hợp duy nhất.',
          subjects: ['Sử dụng ngôn ngữ: 60 câu (30 Việt + 30 Anh)', 'Toán học: 30 câu', 'Tư duy khoa học: 30 câu (Logic & phân tích số liệu)'],
          structureRows: [
            { part: 'Phần 1 · Sử dụng ngôn ngữ', detail: '60 câu TN 4 lựa chọn (30 câu Tiếng Việt + 30 câu Tiếng Anh)' },
            { part: 'Phần 2 · Toán học', detail: '30 câu TN 4 lựa chọn (tư duy toán học & giải quyết vấn đề)' },
            { part: 'Phần 3 · Tư duy khoa học', detail: '30 câu TN 4 lựa chọn (Logic, phân tích số liệu & suy luận khoa học)' }
          ],
          scoringPoints: [
            'Một bài thi tổng hợp duy nhất gồm 120 câu trắc nghiệm nhiều lựa chọn trong 150 phút.',
            'Tổng điểm tối đa 1.200 điểm, chấm theo mô hình IRT (trọng số từng câu tùy độ khó và độ phân biệt).',
            'Hơn 100 trường đại học, cao đẳng trên cả nước sử dụng kết quả V-ACT để xét tuyển.'
          ],
          sources: [
            { label: 'Cổng thi V-ACT (ĐHQG TP.HCM)', url: 'https://thinangluc.vnuhcm.edu.vn' },
            { label: 'Kế hoạch V-ACT 2026 (ĐHQG TP.HCM)', url: 'https://vnuhcm.edu.vn/bai-viet/dhqg-hcm-cong-bo-ke-hoach-to-chuc-ky-thi-danh-gia-nang-luc-nam-2026-voi-hai-dot-thi-tren-ca-nuoc' }
          ]
        },
        {
          id: 'spt',
          shortName: 'SPT',
          subTag: 'ĐH Sư phạm Hà Nội',
          name: 'Kỳ thi Đánh giá Năng lực SPT',
          org: 'Trường Đại học Sư phạm Hà Nội (HNUE)',
          gradeTarget: 'rieng',
          termTarget: 'spt',
          mode: 'Trên giấy',
          scale: '10 điểm / môn',
          duration: 'Toán, Văn: 90 phút · Khác: 60 phút',
          fee: '250.000đ / môn thi',
          feeNote: 'Lệ phí dự thi năm 2026 của ĐH Sư phạm Hà Nội là 250.000đ/môn (lệ phí phúc khảo: 100.000đ/môn; không hoàn lại sau khi nộp).',
          highlight: 'Kết hợp cả Trắc nghiệm & Tự luận trên giấy; đánh giá sâu tư duy học thuật.',
          subjects: ['Toán học', 'Ngữ văn', 'Tiếng Anh', 'Vật lí', 'Hóa học', 'Sinh học', 'Lịch sử', 'Địa lí', 'Tin học', 'GDKT & PL', 'Công nghệ'],
          structureRows: [
            { part: 'Toán, Lý, Hóa, Sinh, Sử, Địa...', detail: 'Kết hợp Trắc nghiệm (~70%: 4 lựa chọn, Đúng/Sai) + Tự luận (~30%)' },
            { part: 'Ngữ văn (90 phút)', detail: 'Trắc nghiệm đọc hiểu (~30%) + Tự luận viết bài nghị luận (~70%)' },
            { part: 'Tiếng Anh (60 phút)', detail: 'Trắc nghiệm 4 lựa chọn (~80%) + Tự luận viết lại câu / đoạn văn (~20%)' }
          ],
          scoringPoints: [
            'Mỗi môn thi độc lập kết hợp trắc nghiệm (nhiều lựa chọn, Đúng/Sai 4 ý) và tự luận.',
            'Chấm theo thang điểm 10 cho từng môn; thí sinh chọn môn phù hợp tổ hợp xét tuyển.',
            'Được Trường ĐH Sư phạm Hà Nội và nhiều trường đại học trên toàn quốc công nhận xét tuyển.'
          ],
          sources: [
            { label: 'Thông báo SPT 2026 (ĐH Sư phạm Hà Nội)', url: 'https://hnue.edu.vn/tin-tuc/11099/thong-bao-ky-thi-doc-lap-dgnl-spt-cua-truong-dai-hoc-su-pham-ha-noi-nam-2026.html' }
          ]
        }
      ];

      function renderTools(root) {
        const active = EXAM_INFO_LIST.find(e => e.id === state.infoTab) || EXAM_INFO_LIST[0];

        root.innerHTML = `
          <div class="max-w-5xl mx-auto space-y-6 animate-fade">
            <!-- 5 Sleek Horizontal Exam Selector Tiles -->
            <div class="flex lg:grid lg:grid-cols-5 gap-2.5 overflow-x-auto no-scrollbar pb-1">
              ${EXAM_INFO_LIST.map(ex => {
                const isCur = ex.id === active.id;
                return `
                  <button type="button" data-infotab="${ex.id}" class="info-tab-btn shrink-0 min-w-[148px] lg:min-w-0 text-left p-3.5 rounded-2xl border transition-all ${
                    isCur
                      ? 'bg-sky-600 text-white border-sky-600 shadow-md'
                      : 'glass-panel border-sky-100 dark:border-slate-800 text-slate-800 dark:text-slate-100 hover:border-sky-300'
                  }">
                    <div class="text-xs sm:text-sm font-extrabold leading-tight">${esc(ex.shortName)}</div>
                    <div class="text-[11px] mt-1 truncate ${isCur ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'}">${esc(ex.subTag)}</div>
                  </button>
                `;
              }).join('')}
            </div>

            <!-- Main Editorial Exam Detail Card -->
            <article class="glass-panel rounded-3xl border border-sky-100 dark:border-slate-800 overflow-hidden shadow-sm">
              <!-- Peace-Blue Header Strip -->
              <div class="hero-mesh text-white px-6 py-6 sm:px-8 sm:py-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div class="space-y-1">
                  <div class="text-xs font-semibold text-sky-100">${esc(active.org)}</div>
                  <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight text-white">${esc(active.name)}</h1>
                </div>
                <button type="button" data-go-exam-grade="${active.gradeTarget}" data-go-exam-term="${active.termTarget}" class="go-exam-filter-btn px-4 py-2.5 rounded-xl bg-white text-sky-900 hover:bg-sky-50 text-xs sm:text-sm font-extrabold shadow-sm shrink-0 transition-colors">
                  Vào kho đề thi này →
                </button>
              </div>

              <!-- 4-Column Icon Key Metrics Bar -->
              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-sky-100/80 dark:bg-slate-800 border-b border-sky-100 dark:border-slate-800">
                <div class="px-5 py-4 bg-[#F7FBFF] dark:bg-slate-900/90 flex items-start gap-3">
                  <div class="w-9 h-9 rounded-xl bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0 mt-0.5">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
                  </div>
                  <div class="min-w-0">
                    <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Hình thức</div>
                    <div class="text-sm font-extrabold text-slate-900 dark:text-white leading-snug mt-0.5">${esc(active.mode)}</div>
                  </div>
                </div>

                <div class="px-5 py-4 bg-[#F7FBFF] dark:bg-slate-900/90 flex items-start gap-3">
                  <div class="w-9 h-9 rounded-xl bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0 mt-0.5">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                  </div>
                  <div class="min-w-0">
                    <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Thời gian làm bài</div>
                    <div class="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white leading-snug mt-0.5">${esc(active.duration)}</div>
                  </div>
                </div>

                <div class="px-5 py-4 bg-[#F7FBFF] dark:bg-slate-900/90 flex items-start gap-3">
                  <div class="w-9 h-9 rounded-xl bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0 mt-0.5">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"/></svg>
                  </div>
                  <div class="min-w-0">
                    <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Thang điểm</div>
                    <div class="text-sm font-extrabold text-sky-700 dark:text-sky-300 leading-snug mt-0.5">${esc(active.scale)}</div>
                  </div>
                </div>

                <div class="px-5 py-4 bg-[#F7FBFF] dark:bg-slate-900/90 flex items-start gap-3">
                  <div class="w-9 h-9 rounded-xl bg-emerald-100/90 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0 mt-0.5">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z"/></svg>
                  </div>
                  <div class="min-w-0">
                    <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Lệ phí dự thi (2026)</div>
                    <div class="text-xs sm:text-sm font-extrabold text-emerald-700 dark:text-emerald-300 leading-snug mt-0.5">${esc(active.fee)}</div>
                  </div>
                </div>
              </div>

              <!-- Balanced Body: Structure Table + Subjects + Scoring -->
              <div class="p-6 sm:p-8 space-y-6">
                ${active.structureRows && active.structureRows.length ? `
                  <div class="space-y-2.5">
                    <h2 class="text-xs font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">Cấu trúc đề thi chi tiết</h2>
                    <div class="rounded-2xl border border-sky-100 dark:border-slate-800 overflow-hidden">
                      <table class="w-full text-left border-collapse text-xs sm:text-sm">
                        <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
                          ${active.structureRows.map(row => `
                            <tr class="bg-white dark:bg-slate-900/80">
                              <td class="py-2.5 px-4 font-bold text-slate-900 dark:text-white w-44 sm:w-56 align-top bg-sky-50/40 dark:bg-slate-800/40">${esc(row.part)}</td>
                              <td class="py-2.5 px-4 text-slate-700 dark:text-slate-200 leading-relaxed">${esc(row.detail)}</td>
                            </tr>
                          `).join('')}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ` : ''}

                <div class="grid grid-cols-1 md:grid-cols-12 gap-7">
                  <div class="md:col-span-5 space-y-3">
                    <h2 class="text-xs font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">Các môn / Phần thi</h2>
                    <ul class="grid grid-cols-1 ${active.subjects.length > 5 ? 'sm:grid-cols-2' : ''} gap-y-2 gap-x-4 text-sm text-slate-800 dark:text-slate-100">
                      ${active.subjects.map(sub => `
                        <li class="flex items-start gap-2">
                          <span class="w-1.5 h-1.5 rounded-full bg-sky-500 shrink-0 mt-2"></span>
                          <span class="font-medium leading-snug">${esc(sub)}</span>
                        </li>
                      `).join('')}
                    </ul>
                  </div>

                  <div class="md:col-span-7 md:border-l md:border-slate-100 dark:md:border-slate-800 md:pl-7 space-y-3">
                    <h2 class="text-xs font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">Cách tính điểm &amp; Lưu ý</h2>
                    <ol class="space-y-2.5 text-sm text-slate-700 dark:text-slate-200">
                      ${active.scoringPoints.map((pt, i) => `
                        <li class="flex items-start gap-2.5">
                          <span class="w-5 h-5 rounded-full bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-300 font-mono text-[11px] font-extrabold flex items-center justify-center shrink-0 mt-0.5">${i + 1}</span>
                          <span class="leading-relaxed">${esc(pt)}</span>
                        </li>
                      `).join('')}
                    </ol>
                  </div>
                </div>
              </div>

              <!-- Fee Note + Official Sources Footer -->
              <div class="px-6 sm:px-8 py-4 bg-slate-50/90 dark:bg-slate-900/60 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <p class="text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl"><strong class="text-slate-800 dark:text-white">Ghi chú lệ phí:</strong> ${esc(active.feeNote)}</p>
                <div class="flex flex-wrap items-center gap-2 shrink-0">
                  ${active.sources.map(src => `<a href="${src.url}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-sky-200 dark:border-slate-700 text-sky-800 dark:text-sky-300 font-bold hover:bg-sky-50 transition-colors">${esc(src.label)} ↗</a>`).join('')}
                </div>
              </div>
            </article>

          </div>
        `;

        root.querySelectorAll('.info-tab-btn').forEach(btn => btn.addEventListener('click', () => {
          state.infoTab = btn.dataset.infotab;
          renderTools(root);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }));
        root.querySelectorAll('.go-exam-filter-btn').forEach(btn => btn.addEventListener('click', () => {
          state.filters.grade = btn.dataset.goExamGrade || '12';
          state.filters.term = btn.dataset.goExamTerm || 'thpt';
          state.filters.subType = 'all';
          state.filters.subject = 'all';
          navigate('dashboard');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }));

      }

      const VN_PROVINCES = [
        'Thành phố Hà Nội', 'Thành phố Hồ Chí Minh', 'Thành phố Hải Phòng',
        'Thành phố Đà Nẵng', 'Thành phố Cần Thơ', 'Thành phố Huế',
        'Tỉnh An Giang', 'Tỉnh Bắc Ninh', 'Tỉnh Cà Mau', 'Tỉnh Cao Bằng',
        'Tỉnh Đắk Lắk', 'Tỉnh Điện Biên', 'Tỉnh Đồng Nai', 'Tỉnh Đồng Tháp',
        'Tỉnh Gia Lai', 'Tỉnh Hà Tĩnh', 'Tỉnh Hưng Yên', 'Tỉnh Khánh Hòa',
        'Tỉnh Lai Châu', 'Tỉnh Lâm Đồng', 'Tỉnh Lạng Sơn', 'Tỉnh Lào Cai',
        'Tỉnh Nghệ An', 'Tỉnh Ninh Bình', 'Tỉnh Phú Thọ', 'Tỉnh Quảng Ngãi',
        'Tỉnh Quảng Ninh', 'Tỉnh Quảng Trị', 'Tỉnh Sơn La', 'Tỉnh Tây Ninh',
        'Tỉnh Thái Nguyên', 'Tỉnh Thanh Hóa', 'Tỉnh Tuyên Quang', 'Tỉnh Vĩnh Long'
      ];

      function renderProfile(root) {
        if (!state.user) {
          showToast('Vui lòng đăng nhập để xem thông tin cá nhân.', 'warn');
          openAuthModal('login');
          navigate('dashboard');
          return;
        }
        const u = state.user;
        const defaultPos = u.role === 'admin' ? 'Quản trị viên' : (u.role === 'teacher' ? 'Giáo viên' : 'Học sinh');
        const positionVal = u.position || defaultPos;
        const gender = u.gender || 'Nam';
        const bioVal = u.bio || '';
        const avatarPreview = u.avatar
          ? `<img id="profileAvatarPreview" src="${u.avatar}" alt="Ảnh đại diện" class="w-20 h-20 rounded-full object-cover border-2 border-sky-200 dark:border-slate-700 shadow-sm shrink-0" />`
          : `<div id="profileAvatarFallback" class="w-20 h-20 rounded-full bg-sky-600 text-white font-extrabold text-2xl flex items-center justify-center border-2 border-sky-200 dark:border-slate-700 shadow-sm shrink-0">${esc((u.name || 'U').charAt(0).toUpperCase())}</div>`;

        root.innerHTML = `
          <div class="max-w-2xl mx-auto space-y-5 animate-fade">
            <!-- Top Title Bar -->
            <div class="flex items-center justify-between gap-3">
              <button type="button" id="profileBackBtn" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl glass-panel border border-sky-100 dark:border-slate-800 text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200 hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/></svg>
                <span>Quay lại</span>
              </button>
              <h1 class="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">Thông tin cá nhân</h1>
              <div class="w-20"></div>
            </div>

            <!-- Profile Main Card -->
            <section class="glass-panel rounded-3xl border border-sky-100 dark:border-slate-800 shadow-sm overflow-hidden">
              <!-- Avatar & Identity Header -->
              <div class="p-6 sm:p-7 bg-sky-50/60 dark:bg-slate-900/70 border-b border-sky-100 dark:border-slate-800 space-y-4">
                <div class="flex flex-wrap items-center gap-4">
                  <div id="profileAvatarWrap">${avatarPreview}</div>
                  <div class="space-y-1.5">
                    <label for="profileAvatarInput" class="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors">
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
                      <span>Đổi ảnh đại diện</span>
                      <span aria-hidden="true">›</span>
                    </label>
                    <input type="file" id="profileAvatarInput" accept="image/jpeg,image/png,image/webp" class="hidden" />
                    <p class="text-[11px] text-slate-500 dark:text-slate-400">JPG, PNG, WEBP — tối đa 5MB.</p>
                  </div>
                </div>
                <div>
                  <div class="flex flex-wrap items-center gap-2">
                    <div id="profileHeaderName" class="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white leading-tight">${esc(u.name || '')}</div>
                    <span id="profileHeaderPos" class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${u.role === 'admin' ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-kyellow' : (u.role === 'teacher' ? 'bg-teal-100 text-teal-900 dark:bg-teal-900/50 dark:text-kmint' : 'bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-200')}">${esc(positionVal)}</span>
                  </div>
                  <div class="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-0.5">${esc(u.email || '')}</div>
                  <div class="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                    <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    <span>Bảo mật 1 thiết bị · Đang đăng nhập trên ${esc(getDeviceLabel())}</span>
                  </div>
                </div>
              </div>

              <!-- Editable Personal Info Form -->
              <form id="profileForm" class="p-6 sm:p-7 space-y-4">
                <div>
                  <label for="profName" class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">Họ và tên</label>
                  <input type="text" id="profName" required value="${esc(u.name || '')}" placeholder="Nhập họ và tên của bạn" class="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium text-slate-900 dark:text-white focus:border-sky-500 outline-none" />
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label for="profEmail" class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">Email</label>
                    <input type="email" id="profEmail" value="${esc(u.email || '')}" readonly class="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-sm text-slate-600 dark:text-slate-300 cursor-not-allowed outline-none" />
                  </div>
                  <div>
                    <label for="profPosition" class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">Chức vụ</label>
                    <input type="text" id="profPosition" value="${esc(positionVal)}" placeholder="VD: Quản trị viên, Giáo viên, Học sinh..." class="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium text-slate-900 dark:text-white focus:border-sky-500 outline-none" />
                  </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label for="profDob" class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">Ngày sinh</label>
                    <input type="date" id="profDob" value="${esc(u.dob || '')}" class="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium text-slate-900 dark:text-white focus:border-sky-500 outline-none" />
                  </div>

                  <div>
                    <span class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-2">Giới tính</span>
                    <div class="flex items-center gap-6 pt-1.5">
                      <label class="inline-flex items-center gap-2 cursor-pointer text-sm font-medium text-slate-800 dark:text-slate-100">
                        <input type="radio" name="profGender" value="Nam" ${gender === 'Nam' ? 'checked' : ''} class="w-4 h-4 text-sky-600 border-slate-400 focus:ring-sky-500" />
                        <span>Nam</span>
                      </label>
                      <label class="inline-flex items-center gap-2 cursor-pointer text-sm font-medium text-slate-800 dark:text-slate-100">
                        <input type="radio" name="profGender" value="Nữ" ${gender === 'Nữ' ? 'checked' : ''} class="w-4 h-4 text-sky-600 border-slate-400 focus:ring-sky-500" />
                        <span>Nữ</span>
                      </label>
                    </div>
                  </div>
                </div>

                <div>
                  <label for="profProvince" class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">Tỉnh/ Thành phố (34 tỉnh, thành)</label>
                  <select id="profProvince" class="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium text-slate-900 dark:text-white focus:border-sky-500 outline-none">
                    <option value="">-- Chọn Tỉnh / Thành phố --</option>
                    ${VN_PROVINCES.map(p => `<option value="${esc(p)}" ${u.province === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
                  </select>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">

                  <div>
                    <label for="profSchool" class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">Trường học</label>
                    <input type="text" id="profSchool" value="${esc(u.school || '')}" placeholder="VD: THPT ..." class="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium text-slate-900 dark:text-white focus:border-sky-500 outline-none" />
                  </div>
                </div>

                <div>
                  <label for="profFacebook" class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">Facebook</label>
                  <input type="text" id="profFacebook" value="${esc(u.facebook || '')}" placeholder="https://www.facebook.com/..." class="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-medium text-slate-900 dark:text-white focus:border-sky-500 outline-none" />
                </div>

                <div>
                  <label for="profBio" class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">Giới thiệu bản thân</label>
                  <textarea id="profBio" rows="4" maxlength="500" placeholder="Mục tiêu đại học, tổ hợp môn yêu thích hoặc vài dòng giới thiệu..." class="w-full p-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:border-sky-500 outline-none leading-relaxed">${esc(bioVal)}</textarea>
                  <div class="text-right text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1"><span id="profBioCount">${bioVal.length}</span>/500</div>
                </div>

                <div class="pt-2">
                  <button type="submit" class="w-full py-3 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white font-extrabold text-sm shadow-md transition-colors">
                    Lưu thay đổi
                  </button>
                </div>
              </form>
            </section>
          </div>
        `;

        let pendingAvatar = u.avatar || '';

        document.getElementById('profileBackBtn').addEventListener('click', () => navigate('dashboard'));

        const bioEl = document.getElementById('profBio');
        const bioCountEl = document.getElementById('profBioCount');
        bioEl.addEventListener('input', () => {
          bioCountEl.textContent = String(bioEl.value.length);
        });

        document.getElementById('profileAvatarInput').addEventListener('change', e => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          if (file.size > 5 * 1024 * 1024) {
            showToast('Ảnh đại diện vượt quá 5MB. Vui lòng chọn ảnh nhẹ hơn.', 'warn');
            return;
          }
          compressImageFile(file, (dataUrl) => {
            pendingAvatar = dataUrl;
            const wrap = document.getElementById('profileAvatarWrap');
            if (wrap) {
              wrap.innerHTML = `<img id="profileAvatarPreview" src="${dataUrl}" alt="Ảnh đại diện" class="w-20 h-20 rounded-full object-cover border-2 border-sky-200 dark:border-slate-700 shadow-sm shrink-0" />`;
            }
            showToast('Đã chọn ảnh đại diện mới. Bấm "Lưu thay đổi" để áp dụng!', 'info');
          });
        });

        document.getElementById('profileForm').addEventListener('submit', e => {
          e.preventDefault();
          const name = (document.getElementById('profName').value || '').trim();
          if (!name) { showToast('Vui lòng nhập Họ và tên.', 'warn'); return; }
          const genderChecked = document.querySelector('input[name="profGender"]:checked');
          const position = (document.getElementById('profPosition').value || '').trim() || defaultPos;
          const updatedFields = {
            name,
            position,
            avatar: pendingAvatar,
            dob: document.getElementById('profDob').value || '',
            gender: genderChecked ? genderChecked.value : 'Nam',
            province: document.getElementById('profProvince').value || '',
            phone: u.phone || '',
            facebook: safeExternalUrl(document.getElementById('profFacebook').value || ''),
            school: (document.getElementById('profSchool').value || '').trim(),
            bio: (document.getElementById('profBio').value || '').trim().slice(0, 500)
          };
          Object.assign(state.user, updatedFields);
          const acc = state.accounts.find(a => a.id === state.user.id);
          if (acc) Object.assign(acc, updatedFields);
          safeSet(STORAGE_KEYS.USER, state.user);
          safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          syncCloudUserProfile(state.user);
          updateHeaderUI();
          const hdrName = document.getElementById('profileHeaderName');
          if (hdrName) hdrName.textContent = name;
          const hdrPos = document.getElementById('profileHeaderPos');
          if (hdrPos) hdrPos.textContent = position;
          showToast('Đã lưu thông tin cá nhân thành công!', 'success');
        });
      }

      function getUserExamCode(u) {
        if (!u) return 'DKS000000';
        const raw = String(u.id || u.email || '0');
        let hash = 0;
        for (let i = 0; i < raw.length; i++) {
          hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0;
        }
        const num = String(Math.abs(hash) % 900000 + 100000);
        return 'DKS' + num;
      }

      // =========================================================
      // 11C. VIEW 8: KẾT QUẢ CỦA TÔI (THEO PHÒNG THI & LỊCH SỬ NỘP BÀI)
      // =========================================================
      function renderMyResults(root) {
        if (!state.user) {
          showToast('Vui lòng đăng nhập để xem kết quả của bạn.', 'warn');
          openAuthModal('login');
          navigate('dashboard');
          return;
        }
        const mineAll = state.history.filter(h => !h.userId || h.userId === state.user.id || h.userId === 'guest');
        const roomFilter = state.myResultsFilter || 'all';
        const filtered = mineAll.filter(h => {
          if (roomFilter === 'all') return true;
          const isRieng = h.grade === 'rieng' || ['vsat', 'hsca', 'vact', 'spt'].includes(h.term);
          if (roomFilter === 'rieng') return isRieng;
          return !isRieng;
        });

        const submittedCount = filtered.length;
        const distinctExamsCount = new Set(filtered.map(h => h.examId || h.title)).size;
        const avg10 = submittedCount
          ? (Math.round((filtered.reduce((acc, h) => acc + (Number(h.score10) || 0), 0) / submittedCount) * 10) / 10).toFixed(1)
          : '—';

        const roomTabs = [
          { id: 'all', label: 'Tất cả phòng' },
          { id: 'thpt', label: 'Phòng luyện đề THPT' },
          { id: 'rieng', label: 'Phòng thi riêng' }
        ];

        root.innerHTML = `
          <div class="max-w-3xl mx-auto space-y-5 animate-fade">
            <!-- Header Row -->
            <div class="flex items-center gap-3">
              <button type="button" id="myResultsBackBtn" aria-label="Quay lại" class="w-10 h-10 rounded-full glass-panel border border-sky-100 dark:border-slate-800 flex items-center justify-center text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors shrink-0">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
              </button>
              <div>
                <h1 class="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">Kết quả của tôi</h1>
                <p class="text-xs text-slate-500 dark:text-slate-400">Số báo danh: <strong class="font-mono text-sky-800 dark:text-sky-300">${esc(getUserExamCode(state.user))}</strong></p>
              </div>
            </div>

            <!-- Room Filter Pills -->
            <div class="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              ${roomTabs.map(t => {
                const active = roomFilter === t.id;
                return `
                  <button type="button" data-res-room="${t.id}" class="res-room-btn shrink-0 px-4 py-2 rounded-full text-xs sm:text-sm font-bold border transition-all ${
                    active
                      ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-sky-100 dark:border-slate-800 hover:border-sky-300'
                  }">${t.label}</button>
                `;
              }).join('')}
            </div>

            <!-- Summary KPI Cards -->
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
              <div class="glass-panel rounded-2xl p-4 sm:p-5 border border-sky-100 dark:border-slate-800 shadow-sm">
                <div class="text-xs font-semibold text-slate-500 dark:text-slate-400">Bài đã nộp</div>
                <div class="text-2xl sm:text-3xl font-mono font-extrabold text-slate-900 dark:text-white mt-1.5">${submittedCount}</div>
              </div>
              <div class="glass-panel rounded-2xl p-4 sm:p-5 border border-sky-100 dark:border-slate-800 shadow-sm">
                <div class="text-xs font-semibold text-slate-500 dark:text-slate-400">Đề đã làm</div>
                <div class="text-2xl sm:text-3xl font-mono font-extrabold text-slate-900 dark:text-white mt-1.5">${distinctExamsCount}</div>
              </div>
              <div class="col-span-2 sm:col-span-1 glass-panel rounded-2xl p-4 sm:p-5 border border-sky-100 dark:border-slate-800 shadow-sm">
                <div class="text-xs font-semibold text-slate-500 dark:text-slate-400">Điểm trung bình</div>
                <div class="text-2xl sm:text-3xl font-mono font-extrabold text-sky-700 dark:text-sky-300 mt-1.5">${avg10}</div>
              </div>
            </div>

            <!-- Submissions List or Clean Empty Box -->
            ${filtered.length === 0 ? `
              <section class="glass-panel rounded-3xl px-6 py-14 text-center border border-sky-100 dark:border-slate-800 shadow-sm space-y-3">
                <p class="text-sm sm:text-base font-medium text-slate-600 dark:text-slate-300">Bạn chưa nộp bài nào.</p>
                <button type="button" id="myResultsGoExamBtn" class="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors">
                  Vào Kho đề thi →
                </button>
              </section>
            ` : `
              <div class="space-y-3">
                ${filtered.map(h => {
                  const s10 = (Math.round((Number(h.score10) || 0) * 10) / 10).toFixed(1);
                  const earned = (Math.round((Number(h.totalEarned) || 0) * 10) / 10).toFixed(1);
                  const maxPts = (Math.round((Number(h.totalMax) || 0) * 10) / 10).toFixed(1);
                  const scoreColor = Number(s10) >= 8 ? 'text-emerald-700 dark:text-emerald-300' : (Number(s10) >= 5 ? 'text-sky-700 dark:text-sky-300' : 'text-rose-600 dark:text-rose-400');
                  const examExists = getAllExams().some(e => e.id === h.examId);
                  return `
                    <article class="glass-panel rounded-2xl p-4 sm:p-5 border border-sky-100 dark:border-slate-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div class="min-w-0 space-y-1.5">
                        <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                          <span class="px-2 py-0.5 rounded-md bg-knavy text-white font-bold">${esc(subjectName(h.subject))}</span>
                          <span class="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-slate-800 text-sky-800 dark:text-sky-300 font-bold">${h.mode === 'practice' ? 'Tự luyện' : 'Thi thật'}</span>
                          ${h.penaltyRate === 0.5 ? '<span class="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-bold">Trừ 50% điểm</span>' : ''}
                          ${h.penaltyRate === 1 ? '<span class="px-2 py-0.5 rounded-md bg-rose-600 text-white font-bold">0,0đ (Vi phạm lần 3)</span>' : ''}
                        </div>
                        <h2 class="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white leading-snug">${esc(h.title)}</h2>
                        <div class="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span>Nộp lúc: ${esc(h.date)}</span>
                          ${h.elapsedSec ? `<span>· Thời gian: ${formatTime(h.elapsedSec)}</span>` : ''}
                        </div>
                      </div>

                      <div class="flex sm:flex-col items-center sm:items-end justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800 sm:pt-0 sm:border-t-0 shrink-0">
                        <div class="sm:text-right">
                          <div class="text-xl sm:text-2xl font-mono font-extrabold ${scoreColor}">${s10}<span class="text-xs text-slate-400 font-semibold">/10</span></div>
                          <div class="text-[11px] font-mono text-slate-500 dark:text-slate-400">${earned} / ${maxPts}đ</div>
                        </div>
                        ${examExists ? `<button type="button" data-retake-hist="${esc(h.examId)}" class="retake-hist-btn px-3 py-1.5 rounded-xl bg-sky-50 dark:bg-slate-800 hover:bg-sky-100 dark:hover:bg-slate-700 border border-sky-200 dark:border-slate-700 text-sky-800 dark:text-sky-300 text-xs font-bold transition-colors">Làm lại</button>` : ''}
                      </div>
                    </article>
                  `;
                }).join('')}
              </div>
            `}
          </div>
        `;

        document.getElementById('myResultsBackBtn').addEventListener('click', () => navigate('dashboard'));
        const goBtn = document.getElementById('myResultsGoExamBtn');
        if (goBtn) goBtn.addEventListener('click', () => navigate('dashboard'));
        root.querySelectorAll('.res-room-btn').forEach(btn => btn.addEventListener('click', () => {
          state.myResultsFilter = btn.dataset.resRoom;
          renderMyResults(root);
        }));
        root.querySelectorAll('.retake-hist-btn').forEach(btn => btn.addEventListener('click', () => {
          startExam(btn.dataset.retakeHist, 'exam');
        }));
      }

      // =========================================================
      // 12. AUTH MODAL & ROUTER
      // =========================================================
      function openAuthModal(mode = 'login') {
        state.authMode = mode;
        const isReg = mode === 'register';
        document.getElementById('authModalTitle').textContent = isReg ? 'Tạo tài khoản Học sinh' : 'Đăng nhập tài khoản';
        document.getElementById('authModalSub').textContent = isReg
          ? 'Hoàn tất hồ sơ miễn phí để luyện đề và lưu tiến độ cá nhân.'
          : 'Sử dụng tài khoản học sinh hoặc giáo viên để vào hệ thống.';
        document.getElementById('authSubmitBtn').textContent = isReg ? 'Tạo tài khoản ngay →' : 'Đăng nhập ngay →';
        document.getElementById('regNameGroup').classList.toggle('hidden', !isReg);
        document.getElementById('regExtraGroup').classList.toggle('hidden', !isReg);
        const sec1 = document.getElementById('regSection1Label');
        if (sec1) sec1.classList.toggle('hidden', !isReg);
        const passRulesEl = document.getElementById('regPassRules');
        if (passRulesEl) passRulesEl.classList.toggle('hidden', !isReg);
        const swText = document.getElementById('authQuickSwitchText');
        const swBtn = document.getElementById('authQuickSwitchBtn');
        if (swText) swText.textContent = isReg ? 'Đã có tài khoản DKSCHOOL?' : 'Chưa có tài khoản DKSCHOOL?';
        if (swBtn) swBtn.textContent = isReg ? 'Đăng nhập ngay' : 'Đăng ký miễn phí';
        updateRegPassRulesUI();
        const activeTabCls = 'py-2.5 rounded-xl bg-white dark:bg-sky-600 text-sky-700 dark:text-white shadow-sm transition-all';
        const idleTabCls = 'py-2.5 rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white transition-all';
        document.getElementById('tabLogin').className = isReg ? idleTabCls : activeTabCls;
        document.getElementById('tabRegister').className = isReg ? activeTabCls : idleTabCls;
        const comboPanel = document.getElementById('authComboPanel');
        const comboChev = document.getElementById('authComboChevron');
        if (comboPanel) comboPanel.classList.add('hidden');
        if (comboChev) comboChev.classList.remove('rotate-180');
        const formEl = document.getElementById('authForm');
        if (formEl) formEl.scrollTop = 0;
        document.getElementById('authModal').classList.remove('hidden');
      }

      function closeAuthModal(clearPending = true) {
        const comboPanel = document.getElementById('authComboPanel');
        const comboChev = document.getElementById('authComboChevron');
        if (comboPanel) comboPanel.classList.add('hidden');
        if (comboChev) comboChev.classList.remove('rotate-180');
        document.getElementById('authModal').classList.add('hidden');
        if (clearPending) pendingExamAfterLogin = null;
      }

      function loginUser(userObj) {
        const newTok = createFreshSessionToken();
        const sessions = safeGet(STORAGE_KEYS.ACTIVE_SESSIONS, {});
        sessions[userObj.id] = { token: newTok, device: getDeviceLabel(), at: Date.now() };
        safeSet(STORAGE_KEYS.ACTIVE_SESSIONS, sessions);
        state.user = sanitizeSessionUser(userObj);
        if (mysqlApi.ready && userObj && userObj.email && userObj.passwordHash) {
          mysqlApi.login(userObj.email, userObj.passwordHash).then(r => { if (r && r.ok) initMySqlBackend(); }).catch(() => {});
        }
        safeSet(STORAGE_KEYS.USER, state.user);
        const queued = pendingExamAfterLogin;
        pendingExamAfterLogin = null;
        closeAuthModal(false);
        updateHeaderUI();
        showToast(`Chào mừng ${userObj.name}!`, 'success');
        if (userObj.role === 'student' && userObj.grade) {
          state.filters.grade = String(userObj.grade);
          const validTerms = ['all', ...getTermsForGrade(state.filters.grade).map(t => t.id)];
          if (!validTerms.includes(state.filters.term)) {
            state.filters.term = 'all';
            state.filters.subType = 'all';
          }
          const validSubjs = getSubjectsForTerm(state.filters.term, state.filters.grade, true).map(s => s.id);
          if (!validSubjs.includes(state.filters.subject)) state.filters.subject = 'all';
        }
        if (queued) {
          navigate('dashboard');
          startExam(queued.exam, queued.mode);
          return;
        }
        if (userObj.role === 'admin') navigate('admin');
        else if (userObj.role === 'teacher') navigate('teacher');
        else navigate('dashboard');
      }

      function navigate(view) {
        if (view === 'admin' && !canAccessAdmin()) { showToast('Bạn không có quyền truy cập khu vực Admin.', 'error'); return; }
        if (view === 'teacher' && !canAccessTeacher()) { showToast('Chỉ Giáo viên được Admin cấp quyền mới vào được Trình tạo đề.', 'warn'); return; }
        if (state.view === 'exam' && view !== 'exam' && state.examSession) {
          openConfirm('Rời phòng thi hiện tại?', 'Bài thi đang làm sẽ chưa được nộp. Tiếp tục?', () => {
            clearInterval(timerInterval);
            clearExamAutosave();
            if (state.examSession) state.examSession.allowExitFullscreen = true;
            state.examSession = null;
            exitExamFullscreen();
            state.view = view;
            updateHeaderUI();
            render();
          });
          return;
        }
        state.view = view;
        updateHeaderUI();
        render();
      }

      function render() {
        const root = document.getElementById('appMain');
        document.body.classList.toggle('exam-focus-mode', state.view === 'exam');
        if (state.view !== 'exam' && typeof window.__dkExamStickyCleanup === 'function') {
          window.__dkExamStickyCleanup();
          window.__dkExamStickyCleanup = null;
        }
        syncExamAntiCapture();
        if (state.view !== 'dashboard') clearInterval(countdownInterval);
        if (state.view === 'dashboard') renderDashboard(root);
        else if (state.view === 'exam') renderExamRoom(root);
        else if (state.view === 'result') renderResult(root);
        else if (state.view === 'mistakes') renderMistakes(root);
        else if (state.view === 'teacher') renderTeacherStudio(root);
        else if (state.view === 'admin') renderAdminPanel(root);
        else if (state.view === 'forum') renderForum(root);
        else if (state.view === 'tools') renderTools(root);
        else if (state.view === 'profile') renderProfile(root);
        else if (state.view === 'myresults') renderMyResults(root);
        renderMathInContainer(root);
      }
      window.addEventListener('load', () => {
        const r = document.getElementById('appMain');
        if (r) renderMathInContainer(r);
      });

      function initTheme() {
        if (safeGet(STORAGE_KEYS.THEME, 'light') === 'dark') {
          document.documentElement.classList.add('dark');
          document.getElementById('themeIconSun').classList.remove('hidden');
          document.getElementById('themeIconMoon').classList.add('hidden');
        }
      }

      document.getElementById('themeToggleBtn').addEventListener('click', () => {
        const isDark = document.documentElement.classList.toggle('dark');
        safeSet(STORAGE_KEYS.THEME, isDark ? 'dark' : 'light');
        document.getElementById('themeIconSun').classList.toggle('hidden', !isDark);
        document.getElementById('themeIconMoon').classList.toggle('hidden', isDark);
      });

      document.getElementById('navLogoBtn').addEventListener('click', () => navigate('dashboard'));
      document.getElementById('footerProfileBtn').addEventListener('click', () => {
        if (!state.user) { showToast('Vui lòng đăng nhập để xem thông tin tài khoản.', 'info'); openAuthModal('login'); return; }
        navigate('profile');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      document.getElementById('footerResultsBtn').addEventListener('click', () => {
        if (!state.user) { showToast('Vui lòng đăng nhập để xem kết quả của bạn.', 'info'); openAuthModal('login'); return; }
        navigate('myresults');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      document.getElementById('footerMistakesBtn').addEventListener('click', () => {
        navigate('mistakes');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      document.getElementById('footerPrivacyBtn').addEventListener('click', () => {
        openConfirm('Chính sách bảo mật DKSCHOOL', 'Thông tin tài khoản, lịch sử làm bài và Góc ôn lại của bạn chỉ được sử dụng cho mục đích học tập và lưu tiến độ cá nhân trên DKSCHOOL, không chia sẻ cho bên thứ ba.', null);
      });
      document.getElementById('footerTermsBtn').addEventListener('click', () => {
        openConfirm('Điều khoản sử dụng DKSCHOOL', 'Mỗi tài khoản chỉ đăng nhập trên 1 thiết bị tại một thời điểm. Khi vào Thi thật, thí sinh tuân thủ chế độ toàn màn hình và quy chế xử lý vi phạm 3 mức của DKSCHOOL.', null);
      });
      document.querySelectorAll('[data-nav]').forEach(btn => btn.addEventListener('click', () => navigate(btn.dataset.nav)));
      document.getElementById('closeAuthModal').addEventListener('click', closeAuthModal);
      const closeAuthMob = document.getElementById('closeAuthModalMobile');
      if (closeAuthMob) closeAuthMob.addEventListener('click', closeAuthModal);
      const quickSwBtn = document.getElementById('authQuickSwitchBtn');
      if (quickSwBtn) quickSwBtn.addEventListener('click', () => openAuthModal(state.authMode === 'register' ? 'login' : 'register'));
      function validateRegisterPassword(pw) {
        const hasLen = pw.length > 8;
        const hasAlphaNum = /[A-Za-z]/.test(pw) && /\d/.test(pw);
        return { ok: hasLen && hasAlphaNum, hasLen, hasAlphaNum };
      }

      function updateRegPassRulesUI() {
        const inp = document.getElementById('authPassword');
        const pw = inp ? inp.value : '';
        const { hasLen, hasAlphaNum } = validateRegisterPassword(pw);
        const setRule = (id, passed, label) => {
          const el = document.getElementById(id);
          if (!el) return;
          el.className = passed
            ? 'flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 font-bold'
            : 'flex items-center gap-1.5 text-slate-500 dark:text-slate-400';
          el.innerHTML = `<span class="font-mono font-bold">${passed ? '✓' : '○'}</span><span>${label}</span>`;
        };
        setRule('rulePassLen', hasLen, 'Trên 8 ký tự (từ 9 ký tự trở lên)');
        setRule('rulePassAlphaNum', hasAlphaNum, 'Bao gồm cả chữ cái và chữ số');
      }

      document.getElementById('authPassword').addEventListener('input', updateRegPassRulesUI);
      document.getElementById('togglePassBtn').addEventListener('click', () => {
        const inp = document.getElementById('authPassword');
        const btn = document.getElementById('togglePassBtn');
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Ẩn' : 'Hiện';
      });
      document.getElementById('tabLogin').addEventListener('click', () => openAuthModal('login'));
      document.getElementById('tabRegister').addEventListener('click', () => openAuthModal('register'));

      document.getElementById('authForm').addEventListener('submit', async e => {
        e.preventDefault();
        const email = document.getElementById('authEmail').value.trim().toLowerCase();
        const password = document.getElementById('authPassword').value.trim();
        const nameInput = document.getElementById('authName').value.trim();
        if (cloud.ready) {
          try {
            if (state.authMode === 'register') {
              const checkPw = validateRegisterPassword(password);
              if (!checkPw.ok) {
                showToast('Mật khẩu đăng ký phải trên 8 ký tự và bao gồm cả chữ cái lẫn chữ số.', 'warn');
                return;
              }
              cloud.claimingSessionToken = createFreshSessionToken();
              const cred = await cloud.sdk.createUserWithEmailAndPassword(cloud.auth, email, password);
              const isRootAdmin = CLOUD_ADMIN_EMAILS.includes(email.toLowerCase());
              const profile = {
                name: nameInput || email.split('@')[0],
                email,
                role: isRootAdmin ? 'admin' : 'student',
                position: isRootAdmin ? 'Quản trị viên' : 'Học sinh',
                grade: document.getElementById('authGrade').value || '12',
                combo: document.getElementById('authCombo').value || 'A01',
                dob: '',
                gender: document.getElementById('authGender').value || 'Nam',
                province: document.getElementById('authProvince').value || '',
                phone: '',
                school: (document.getElementById('authSchool').value || '').trim(),
                facebook: '',
                bio: (document.getElementById('authBio').value || '').trim().slice(0, 500),
                subject: '',
                active: true,
                xp: 0,
                streak: 0,
                activeSessionId: cloud.claimingSessionToken || createFreshSessionToken(),
                activeDevice: getDeviceLabel(),
                lastLoginAt: Date.now(),
                createdAt: new Date().toLocaleDateString('vi-VN')
              };
              await cloud.sdk.setDoc(cloud.sdk.doc(cloud.db, 'users', cred.user.uid), profile);
              closeAuthModal(false);
              showToast('Đăng ký tài khoản thành công trên DKSCHOOL!', 'success');
            } else {
              cloud.claimingSessionToken = createFreshSessionToken();
              await cloud.sdk.signInWithEmailAndPassword(cloud.auth, email, password);
              closeAuthModal(false);
              showToast('Đăng nhập thành công!', 'success');
            }
          } catch (err) {
            showToast('Email hoặc mật khẩu chưa đúng, hoặc tài khoản đã tồn tại.', 'error');
          }
          return;
        }
        if (state.authMode === 'register') {
          const checkPw = validateRegisterPassword(password);
          if (!checkPw.ok) {
            showToast('Mật khẩu đăng ký phải trên 8 ký tự và bao gồm cả chữ cái lẫn chữ số.', 'warn');
            return;
          }
          if (state.accounts.some(a => a.email.toLowerCase() === email)) { showToast('Email này đã được đăng ký.', 'warn'); return; }
          const newStudent = {
            id: 'acc-st-' + Date.now(),
            name: nameInput || email.split('@')[0],
            email,
            passwordHash: hashPassword(password),
            role: 'student',
            position: 'Học sinh',
            grade: document.getElementById('authGrade').value || '12',
            combo: document.getElementById('authCombo').value || 'A01',
            dob: '',
            gender: document.getElementById('authGender').value || 'Nam',
            province: document.getElementById('authProvince').value || '',
            phone: '',
            school: (document.getElementById('authSchool').value || '').trim(),
            facebook: '',
            bio: (document.getElementById('authBio').value || '').trim().slice(0, 500),
            subject: '',
            active: true,
            xp: 0,
            streak: 0,
            createdAt: new Date().toLocaleDateString('vi-VN')
          };
          state.accounts.push(newStudent);
          safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          loginUser(newStudent);
        } else {
          if (Date.now() < loginGuard.lockedUntil) {
            const waitSec = Math.ceil((loginGuard.lockedUntil - Date.now()) / 1000);
            showToast(`Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau ${waitSec} giây.`, 'error');
            return;
          }
          const found = state.accounts.find(a => a.email.toLowerCase() === email);
          if (!found || !verifyAccountPassword(found, password)) {
            loginGuard.fails++;
            if (loginGuard.fails >= 5) {
              loginGuard.lockedUntil = Date.now() + 60000;
              loginGuard.fails = 0;
              showToast('Nhập sai quá 5 lần. Tạm khóa đăng nhập 60 giây để bảo vệ tài khoản.', 'error');
            } else {
              showToast('Email hoặc mật khẩu chưa chính xác.', 'error');
            }
            return;
          }
          if (found.active === false) { showToast('Tài khoản này đã bị Quản trị viên tạm khóa.', 'error'); return; }
          loginGuard.fails = 0;
          loginGuard.lockedUntil = 0;
          loginUser(found);
        }
      });

      document.getElementById('confirmCancelBtn').addEventListener('click', () => { document.getElementById('confirmModal').classList.add('hidden'); confirmCallback = null; });
      document.getElementById('confirmOkBtn').addEventListener('click', () => { document.getElementById('confirmModal').classList.add('hidden'); const fn = confirmCallback; confirmCallback = null; if (typeof fn === 'function') fn(); });
      document.getElementById('authModal').addEventListener('click', e => { if (e.target.id === 'authModal') closeAuthModal(); });
      document.getElementById('confirmModal').addEventListener('click', e => { if (e.target.id === 'confirmModal') { document.getElementById('confirmModal').classList.add('hidden'); confirmCallback = null; } });
      const examRulesX = document.getElementById('examRulesCloseXBtn');
      if (examRulesX) examRulesX.addEventListener('click', () => {
        pendingExamLaunch = null;
        document.getElementById('examRulesModal').classList.add('hidden');
      });
      document.getElementById('examRulesCancelBtn').addEventListener('click', () => {
        document.getElementById('examRulesModal').classList.add('hidden');
        pendingExamLaunch = null;
      });
      const rModeExam = document.getElementById('rulesModeExamBtn');
      const rModePrac = document.getElementById('rulesModePracticeBtn');
      if (rModeExam) rModeExam.addEventListener('click', () => {
        if (pendingExamLaunch) startExam(pendingExamLaunch.exam, 'exam', false);
      });
      if (rModePrac) rModePrac.addEventListener('click', () => {
        if (pendingExamLaunch) startExam(pendingExamLaunch.exam, 'practice', false);
      });
      const rShuffleCodeBtn = document.getElementById('examRulesShuffleCodeBtn');
      if (rShuffleCodeBtn) rShuffleCodeBtn.addEventListener('click', () => {
        const codeSel = document.getElementById('examRulesCodeSelect');
        if (!codeSel) return;
        const codes = ['101', '102', '103', '104'];
        const cur = codeSel.value;
        const nextPool = codes.filter(c => c !== cur);
        codeSel.value = nextPool[Math.floor(Math.random() * nextPool.length)];
      });
      document.getElementById('examRulesStartBtn').addEventListener('click', () => {
        if (!pendingExamLaunch) return;
        const { exam, mode } = pendingExamLaunch;
        pendingExamLaunch = null;
        document.getElementById('examRulesModal').classList.add('hidden');
        const baseExam = getAllExams().find(e => e.id === exam.id) || exam;
        const codeSel = document.getElementById('examRulesCodeSelect');
        const attemptCount = getExamAttemptCount(baseExam.id);
        let chosenCode = codeSel ? codeSel.value : (attemptCount >= 1 ? 'RAND' : 'GOC');
        if (chosenCode === 'RAND') chosenCode = String(101 + Math.floor(Math.random() * 899));
        const prepared = chosenCode === 'GOC'
          ? { ...baseExam, _codePrepared: true, code: baseExam.code || 'GOC' }
          : prepareExamForCode(baseExam, chosenCode);
        startExam(prepared, mode, true);
      });
      document.getElementById('examRulesModal').addEventListener('click', e => {
        if (e.target.id === 'examRulesModal') {
          document.getElementById('examRulesModal').classList.add('hidden');
          pendingExamLaunch = null;
        }
      });

      document.getElementById('examCurtainResumeBtn').addEventListener('click', () => {
        deactivateExamPrivacyCurtain();
        if (isStrictExamActive() && !isDocFullscreen()) requestExamFullscreen();
      });

            document.getElementById('violationAckBtn').addEventListener('click', () => {
        const btn = document.getElementById('violationAckBtn');
        document.getElementById('violationModal').classList.add('hidden');
        deactivateExamPrivacyCurtain();
        if (btn && btn.dataset.finalZero !== '1' && state.view === 'exam' && state.examSession && state.examSession.mode === 'exam') {
          requestExamFullscreen();
        }
      });
      document.getElementById('closeLightboxBtn').addEventListener('click', () => document.getElementById('imgLightboxModal').classList.add('hidden'));
      document.getElementById('imgLightboxModal').addEventListener('click', e => { if (e.target.id === 'imgLightboxModal') document.getElementById('imgLightboxModal').classList.add('hidden'); });
      document.addEventListener('click', e => {
        const dd = document.getElementById('userAvatarDropdown');
        const wrap = document.getElementById('userMenuWrapper');
        if (dd && !dd.classList.contains('hidden') && wrap && !wrap.contains(e.target)) {
          dd.classList.add('hidden');
        }
      });
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
          closeAuthModal();
          const dd = document.getElementById('userAvatarDropdown');
          if (dd) dd.classList.add('hidden');
          document.getElementById('confirmModal').classList.add('hidden');
          document.getElementById('examRulesModal').classList.add('hidden');
          document.getElementById('imgLightboxModal').classList.add('hidden');
          confirmCallback = null;
          pendingExamLaunch = null;
        }
      });

      // Sync updated default Admin profile into existing local cache once
      (function syncAdminDefaultProfile() {
        const seedAdmin = SEED_ACCOUNTS[0];
        if (!seedAdmin) return;
        const verKey = 'dkschool_admin_profile_ver';
        // Migrate any legacy plaintext passwords in localStorage to SHA-256 passwordHash
        let migratedAny = false;
        state.accounts.forEach(a => {
          if (a.password) {
            a.passwordHash = hashPassword(a.password);
            delete a.password;
            migratedAny = true;
          }
          if (a.phone !== undefined) {
            delete a.phone;
            migratedAny = true;
          }
        });
        // assignDefaultStudentClasses
        state.accounts.forEach(a => {
          if (a.role === 'student' && !a.className) { a.className = '12A1'; migratedAny = true; }
        });
        if (migratedAny) safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
        if (state.user && (state.user.password || state.user.passwordHash)) {
          state.user = sanitizeSessionUser(state.user);
          safeSet(STORAGE_KEYS.USER, state.user);
        }
        if (safeGet(verKey, 0) < 6) {
          const patch = {
            name: seedAdmin.name,
            email: seedAdmin.email,
            passwordHash: seedAdmin.passwordHash,
            position: seedAdmin.position,
            dob: seedAdmin.dob,
            gender: seedAdmin.gender,
            province: seedAdmin.province,
            facebook: seedAdmin.facebook,
            school: seedAdmin.school,
            bio: seedAdmin.bio,
            avatar: seedAdmin.avatar
          };
          const acc = state.accounts.find(a => a.id === 'acc-admin-01' || a.role === 'admin');
          if (acc) {
            Object.assign(acc, patch);
            safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          }
          if (state.user && (state.user.id === 'acc-admin-01' || state.user.role === 'admin')) {
            state.user = sanitizeSessionUser({ ...state.user, ...patch });
            safeSet(STORAGE_KEYS.USER, state.user);
          }
          state.accounts = state.accounts.filter(a => a.id !== 'acc-student-01' && a.email !== 'hocsinh@dkschool.vn');
          safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          if (state.user && (state.user.id === 'acc-student-01' || state.user.email === 'hocsinh@dkschool.vn')) {
            state.user = null;
            safeSet(STORAGE_KEYS.USER, null);
          }
          safeSet(verKey, 6);
        }
        if (safeGet(verKey, 0) < 9) {
          const seedAdmin2 = SEED_ACCOUNTS.find(a => a.id === 'acc-admin-02');
          if (seedAdmin2) {
            const existing2 = state.accounts.find(a => a.id === 'acc-admin-02' || a.email === 'myduyen@dkschool.vn');
            if (!existing2) {
              state.accounts.push({ ...seedAdmin2 });
            } else {
              Object.assign(existing2, seedAdmin2);
            }
            safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
            if (state.user && (state.user.id === 'acc-admin-02' || state.user.email === 'myduyen@dkschool.vn')) {
              state.user = sanitizeSessionUser({ ...state.user, ...seedAdmin2 });
              safeSet(STORAGE_KEYS.USER, state.user);
            }
          }
          safeSet(verKey, 9);
        }
        if (safeGet(verKey, 0) < 10) {
          let changed = false;
          state.accounts.forEach(a => {
            if (a && typeof a.email === 'string' && a.email.toLowerCase().endsWith('@dkschool.vn')) {
              a.email = a.email.replace(/@dkschool\.vn$/i, '@gmail.com');
              changed = true;
            }
          });
          if (changed) safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          if (state.user && typeof state.user.email === 'string' && state.user.email.toLowerCase().endsWith('@dkschool.vn')) {
            state.user = sanitizeSessionUser({ ...state.user, email: state.user.email.replace(/@dkschool\.vn$/i, '@gmail.com') });
            safeSet(STORAGE_KEYS.USER, state.user);
          }
          safeSet(verKey, 10);
        }
        if (safeGet(verKey, 0) < 11) {
          const emailMap = {
            'truongkhanh@gmail.com': 'truongkhanhdkschool@gmail.com',
            'truongkhanh@dkschool.vn': 'truongkhanhdkschool@gmail.com',
            'myduyen@gmail.com': 'myduyendkschool@gmail.com',
            'myduyen@dkschool.vn': 'myduyendkschool@gmail.com'
          };
          let changed = false;
          state.accounts.forEach(a => {
            if (a && typeof a.email === 'string') {
              const mapped = emailMap[a.email.toLowerCase()];
              if (mapped && a.email !== mapped) {
                a.email = mapped;
                changed = true;
              }
            }
          });
          if (changed) safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          if (state.user && typeof state.user.email === 'string') {
            const mappedUser = emailMap[state.user.email.toLowerCase()];
            if (mappedUser && state.user.email !== mappedUser) {
              state.user = sanitizeSessionUser({ ...state.user, email: mappedUser });
              safeSet(STORAGE_KEYS.USER, state.user);
            }
          }
          safeSet(verKey, 11);
        }
        if (safeGet(verKey, 0) < 12) {
          state.customExams = [];
          state.bookmarks = [];
          safeSet(STORAGE_KEYS.CUSTOM_EXAMS, []);
          safeSet(STORAGE_KEYS.BOOKMARKS, []);
          clearExamAutosave();
          safeSet(verKey, 12);
        }
        if (safeGet(verKey, 0) < 13) {
          let added = false;
          SEED_ACCOUNTS.filter(a => a.role === 'student').forEach(seedStu => {
            const exists = state.accounts.some(a =>
              a.id === seedStu.id || (a.email && a.email.toLowerCase() === seedStu.email.toLowerCase())
            );
            if (!exists) {
              state.accounts.push({ ...seedStu });
              added = true;
            }
          });
          if (added) safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          safeSet(verKey, 13);
        }
        if (safeGet(verKey, 0) < 14) {
          const stuIds = new Set(SEED_ACCOUNTS.filter(a => a.role === 'student').map(a => a.id));
          let changed = false;
          state.accounts.forEach(a => {
            if (stuIds.has(a.id)) {
              a.school = 'Trường THCS và THPT Đại An';
              a.province = 'Tỉnh Vĩnh Long';
              changed = true;
            }
          });
          if (changed) safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          if (state.user && stuIds.has(state.user.id)) {
            state.user = sanitizeSessionUser({ ...state.user, school: 'Trường THCS và THPT Đại An', province: 'Tỉnh Vĩnh Long' });
            safeSet(STORAGE_KEYS.USER, state.user);
          }
          safeSet(verKey, 14);
        }
        if (safeGet(verKey, 0) < 15) {
          const seedMap = {};
          SEED_ACCOUNTS.filter(a => a.role === 'student').forEach(s => { seedMap[s.id] = s.name; });
          let changed = false;
          state.accounts.forEach(a => {
            if (seedMap[a.id] && a.name !== seedMap[a.id]) {
              a.name = seedMap[a.id];
              changed = true;
            }
          });
          if (changed) safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          if (state.user && seedMap[state.user.id] && state.user.name !== seedMap[state.user.id]) {
            state.user = sanitizeSessionUser({ ...state.user, name: seedMap[state.user.id] });
            safeSet(STORAGE_KEYS.USER, state.user);
          }
          safeSet(verKey, 15);
        }
        if (safeGet(verKey, 0) < 16) {
          const seedMap = {};
          SEED_ACCOUNTS.filter(a => a.role === 'student').forEach(s => { seedMap[s.id] = s; });
          let changed = false;
          state.accounts.forEach(a => {
            const s = seedMap[a.id];
            if (s) {
              a.name = s.name;
              a.email = s.email;
              a.dob = s.dob;
              a.phone = s.phone;
              a.school = s.school;
              a.province = s.province;
              changed = true;
            }
          });
          if (changed) safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          if (state.user && seedMap[state.user.id]) {
            const s = seedMap[state.user.id];
            state.user = sanitizeSessionUser({
              ...state.user,
              name: s.name,
              email: s.email,
              dob: s.dob,
              phone: s.phone,
              school: s.school,
              province: s.province
            });
            safeSet(STORAGE_KEYS.USER, state.user);
          }
          safeSet(verKey, 16);
        }
        if (safeGet(verKey, 0) < 17) {
          const seedMap = {};
          SEED_ACCOUNTS.filter(a => a.role === 'student').forEach(s => { seedMap[s.id] = s; });
          let changed = false;
          state.accounts.forEach(a => {
            const s = seedMap[a.id];
            if (s && a.gender !== s.gender) {
              a.gender = s.gender;
              changed = true;
            }
          });
          if (changed) safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          if (state.user && seedMap[state.user.id]) {
            state.user = sanitizeSessionUser({ ...state.user, gender: seedMap[state.user.id].gender });
            safeSet(STORAGE_KEYS.USER, state.user);
          }
          safeSet(verKey, 17);
        }
        if (safeGet(verKey, 0) < 18) {
          let added = false;
          SEED_ACCOUNTS.filter(a => a.role === 'teacher').forEach(seedGv => {
            const exists = state.accounts.some(a =>
              a.id === seedGv.id || (a.email && a.email.toLowerCase() === seedGv.email.toLowerCase())
            );
            if (!exists) {
              state.accounts.push({ ...seedGv });
              added = true;
            }
          });
          if (added) safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          safeSet(verKey, 18);
        }
        if (safeGet(verKey, 0) < 19) {
          let changed = false;
          SEED_ACCOUNTS.filter(a => a.role === 'teacher').forEach(seedGv => {
            const existing = state.accounts.find(a =>
              a.id === seedGv.id || (a.email && a.email.toLowerCase() === seedGv.email.toLowerCase())
            );
            if (!existing) {
              state.accounts.push({ ...seedGv });
              changed = true;
            } else {
              existing.school = seedGv.school;
              existing.province = seedGv.province;
              if (seedGv.dob && !existing.dob) existing.dob = seedGv.dob;
              changed = true;
            }
          });
          if (changed) safeSet(STORAGE_KEYS.ACCOUNTS, state.accounts);
          safeSet(verKey, 19);
        }
      })();

      (function populateAuthProvinces() {
        const sel = document.getElementById('authProvince');
        if (!sel) return;
        sel.innerHTML = '<option value="">-- Chọn Tỉnh / Thành phố --</option>' +
          VN_PROVINCES.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
      })();

      const ADMISSION_COMBO_GROUPS = [{"group": "Khối A (Toán – Khoa học tự nhiên & mở rộng)", "items": [["A00", "Toán, Vật lý, Hóa học"], ["A01", "Toán, Vật lý, Tiếng Anh"], ["A02", "Toán, Vật lý, Sinh học"], ["A03", "Toán, Vật lý, Lịch sử"], ["A04", "Toán, Vật lý, Địa lí"], ["A05", "Toán, Hóa học, Lịch sử"], ["A06", "Toán, Hóa học, Địa lí"], ["A07", "Toán, Lịch sử, Địa lí"], ["A08", "Toán, Lịch sử, Giáo dục KT&PL"], ["A09", "Toán, Địa lí, Giáo dục KT&PL"], ["A10", "Toán, Vật lý, Giáo dục KT&PL"], ["A11", "Toán, Hóa học, Giáo dục KT&PL"], ["AH1", "Toán, Địa lí, Tiếng Hàn"], ["AH2", "Toán, Hóa học, Tiếng Hàn"], ["AH3", "Toán, Vật lý, Tiếng Hàn"], ["AH4", "Toán, Sinh học, Tiếng Hàn"]]}, {"group": "Khối B (Toán – Sinh học – Y Dược)", "items": [["B00", "Toán, Hóa học, Sinh học"], ["B01", "Toán, Sinh học, Lịch sử"], ["B02", "Toán, Sinh học, Địa lí"], ["B03", "Toán, Ngữ văn, Sinh học"], ["B04", "Toán, Sinh học, Giáo dục KT&PL"], ["B08", "Toán, Sinh học, Tiếng Anh"]]}, {"group": "Khối C (Ngữ văn – Khoa học xã hội)", "items": [["C00", "Ngữ văn, Lịch sử, Địa lí"], ["C01", "Toán, Ngữ văn, Vật lý"], ["C02", "Toán, Ngữ văn, Hóa học"], ["C03", "Toán, Ngữ văn, Lịch sử"], ["C04", "Ngữ văn, Toán, Địa lí"], ["C05", "Ngữ văn, Vật lý, Hóa học"], ["C06", "Ngữ văn, Vật lý, Sinh học"], ["C07", "Ngữ văn, Vật lý, Lịch sử"], ["C08", "Ngữ văn, Hóa học, Sinh học"], ["C09", "Ngữ văn, Vật lý, Địa lí"], ["C10", "Ngữ văn, Hóa học, Lịch sử"], ["C11", "Ngữ văn, Địa lí, Hóa học"], ["C12", "Ngữ văn, Sinh học, Lịch sử"], ["C13", "Ngữ văn, Sinh học, Địa lí"], ["C14", "Ngữ văn, Toán, Giáo dục KT&PL"], ["C15", "Ngữ văn, Toán, Khoa học xã hội"], ["C19", "Ngữ văn, Lịch sử, Giáo dục KT&PL"], ["C20", "Ngữ văn, Địa lí, Giáo dục KT&PL"]]}, {"group": "Khối D (Ngoại ngữ – Toán – Ngữ văn & mở rộng)", "items": [["D01", "Ngữ văn, Toán, Tiếng Anh"], ["D02", "Ngữ văn, Toán, Tiếng Nga"], ["D03", "Ngữ văn, Toán, Tiếng Pháp"], ["D04", "Ngữ văn, Toán, Tiếng Trung"], ["D05", "Ngữ văn, Toán, Tiếng Đức"], ["D06", "Ngữ văn, Toán, Tiếng Nhật"], ["D07", "Toán, Hóa học, Tiếng Anh"], ["D08", "Toán, Sinh học, Tiếng Anh"], ["D09", "Toán, Tiếng Anh, Lịch sử"], ["D10", "Toán, Tiếng Anh, Địa lí"], ["D11", "Ngữ văn, Vật lý, Tiếng Anh"], ["D12", "Ngữ văn, Hóa học, Tiếng Anh"], ["D13", "Ngữ văn, Sinh học, Tiếng Anh"], ["D14", "Ngữ văn, Lịch sử, Tiếng Anh"], ["D15", "Ngữ văn, Địa lí, Tiếng Anh"], ["D18", "Toán, Địa lí, Tiếng Nhật"], ["D19", "Toán, Địa lí, Tiếng Pháp"], ["D20", "Toán, Địa lí, Tiếng Trung"], ["D21", "Toán, Hóa học, Tiếng Đức"], ["D22", "Toán, Hóa học, Tiếng Nga"], ["D23", "Toán, Hóa học, Tiếng Nhật"], ["D24", "Toán, Hóa học, Tiếng Pháp"], ["D25", "Toán, Hóa học, Tiếng Trung"], ["D26", "Toán, Vật lý, Tiếng Đức"], ["D27", "Toán, Vật lý, Tiếng Nga"], ["D28", "Toán, Vật lý, Tiếng Nhật"], ["D29", "Toán, Vật lý, Tiếng Pháp"], ["D30", "Toán, Vật lý, Tiếng Trung"], ["D31", "Toán, Sinh học, Tiếng Đức"], ["D32", "Toán, Sinh học, Tiếng Nga"], ["D33", "Toán, Sinh học, Tiếng Nhật"], ["D34", "Toán, Sinh học, Tiếng Pháp"], ["D35", "Toán, Sinh học, Tiếng Trung"], ["D36", "Toán, Lịch sử, Tiếng Đức"], ["D37", "Toán, Lịch sử, Tiếng Nga"], ["D38", "Toán, Lịch sử, Tiếng Nhật"], ["D39", "Toán, Lịch sử, Tiếng Pháp"], ["D40", "Toán, Lịch sử, Tiếng Trung"], ["D41", "Ngữ văn, Địa lí, Tiếng Đức"], ["D42", "Ngữ văn, Địa lí, Tiếng Nga"], ["D43", "Ngữ văn, Địa lí, Tiếng Nhật"], ["D44", "Ngữ văn, Địa lí, Tiếng Pháp"], ["D45", "Ngữ văn, Địa lí, Tiếng Trung"], ["D50", "Ngữ văn, Hóa học, Tiếng Trung"], ["D55", "Ngữ văn, Vật lý, Tiếng Trung"], ["D61", "Ngữ văn, Lịch sử, Tiếng Đức"], ["D63", "Ngữ văn, Lịch sử, Tiếng Nhật"], ["D64", "Ngữ văn, Lịch sử, Tiếng Pháp"], ["D65", "Ngữ văn, Lịch sử, Tiếng Trung"], ["D66", "Ngữ văn, Giáo dục KT&PL, Tiếng Anh"], ["D68", "Ngữ văn, Giáo dục KT&PL, Tiếng Nga"], ["D70", "Ngữ văn, Giáo dục KT&PL, Tiếng Pháp"], ["D71", "Ngữ văn, Giáo dục KT&PL, Tiếng Đức"], ["D78", "Ngữ văn, Khoa học xã hội, Tiếng Anh"], ["D84", "Toán, Giáo dục KT&PL, Tiếng Anh"], ["D90", "Toán, Khoa học tự nhiên, Tiếng Anh"], ["D96", "Toán, Khoa học xã hội, Tiếng Anh"], ["DD2", "Ngữ văn, Toán, Tiếng Hàn"], ["DH1", "Ngữ văn, Địa lí, Tiếng Hàn"], ["DH2", "Ngữ văn, Hóa học, Tiếng Hàn"], ["DH3", "Ngữ văn, Vật lý, Tiếng Hàn"], ["DH4", "Ngữ văn, Sinh học, Tiếng Hàn"], ["DH5", "Ngữ văn, Lịch sử, Tiếng Hàn"]]}, {"group": "Khối X & Y (Mới — Tin học, Công nghệ, GDKT&PL)", "items": [["X01", "Toán, Ngữ văn, Giáo dục KT&PL"], ["X02", "Toán, Ngữ văn, Tin học"], ["X03", "Toán, Ngữ văn, Công nghệ công nghiệp"], ["X04", "Toán, Ngữ văn, Công nghệ nông nghiệp"], ["X05", "Toán, Vật lý, Giáo dục KT&PL"], ["X06", "Toán, Vật lý, Tin học"], ["X07", "Toán, Vật lý, Công nghệ công nghiệp"], ["X08", "Toán, Vật lý, Công nghệ nông nghiệp"], ["X09", "Toán, Hóa học, Giáo dục KT&PL"], ["X10", "Toán, Hóa học, Tin học"], ["X11", "Toán, Hóa học, Công nghệ công nghiệp"], ["X12", "Toán, Hóa học, Công nghệ nông nghiệp"], ["X13", "Toán, Sinh học, Giáo dục KT&PL"], ["X14", "Toán, Sinh học, Tin học"], ["X15", "Toán, Sinh học, Công nghệ công nghiệp"], ["X16", "Toán, Sinh học, Công nghệ nông nghiệp"], ["X18", "Toán, Lịch sử, Tin học"], ["X19", "Toán, Lịch sử, Công nghệ công nghiệp"], ["X20", "Toán, Lịch sử, Công nghệ nông nghiệp"], ["X21", "Toán, Địa lí, Giáo dục KT&PL"], ["X22", "Toán, Địa lí, Tin học"], ["X23", "Toán, Địa lí, Công nghệ công nghiệp"], ["X24", "Toán, Địa lí, Công nghệ nông nghiệp"], ["X25", "Toán, Giáo dục KT&PL, Tiếng Anh"], ["X26", "Toán, Tiếng Anh, Tin học"], ["X27", "Toán, Tiếng Anh, Công nghệ công nghiệp"], ["X28", "Toán, Tiếng Anh, Công nghệ nông nghiệp"], ["X29", "Toán, Giáo dục KT&PL, Tiếng Nga"], ["X30", "Toán, Tin học, Tiếng Nga"], ["X33", "Toán, Giáo dục KT&PL, Tiếng Pháp"], ["X34", "Toán, Tin học, Tiếng Pháp"], ["X37", "Toán, Giáo dục KT&PL, Tiếng Trung"], ["X38", "Toán, Tin học, Tiếng Trung"], ["X39", "Toán, Công nghệ công nghiệp, Tiếng Trung"], ["X40", "Toán, Công nghệ nông nghiệp, Tiếng Trung"], ["X41", "Toán, Giáo dục KT&PL, Tiếng Đức"], ["X42", "Toán, Tin học, Tiếng Đức"], ["X45", "Toán, Giáo dục KT&PL, Tiếng Nhật"], ["X46", "Toán, Tiếng Nhật, Tin học"], ["X49", "Toán, Giáo dục KT&PL, Tiếng Hàn"], ["X50", "Toán, Tin học, Tiếng Hàn"], ["X53", "Toán, Giáo dục KT&PL, Tin học"], ["X54", "Toán, Giáo dục KT&PL, Công nghệ công nghiệp"], ["X55", "Toán, Giáo dục KT&PL, Công nghệ nông nghiệp"], ["X56", "Toán, Tin học, Công nghệ công nghiệp"], ["X57", "Toán, Tin học, Công nghệ nông nghiệp"], ["X58", "Ngữ văn, Vật lý, Giáo dục KT&PL"], ["X59", "Ngữ văn, Vật lý, Tin học"], ["X60", "Ngữ văn, Vật lý, Công nghệ công nghiệp"], ["X61", "Ngữ văn, Vật lý, Công nghệ nông nghiệp"], ["X62", "Ngữ văn, Hóa học, Giáo dục KT&PL"], ["X63", "Ngữ văn, Hóa học, Tin học"], ["X64", "Ngữ văn, Hóa học, Công nghệ công nghiệp"], ["X65", "Ngữ văn, Hóa học, Công nghệ nông nghiệp"], ["X66", "Ngữ văn, Sinh học, Giáo dục KT&PL"], ["X67", "Ngữ văn, Sinh học, Tin học"], ["X68", "Ngữ văn, Sinh học, Công nghệ công nghiệp"], ["X69", "Ngữ văn, Sinh học, Công nghệ nông nghiệp"], ["X70", "Ngữ văn, Lịch sử, Giáo dục KT&PL"], ["X71", "Ngữ văn, Lịch sử, Tin học"], ["X72", "Ngữ văn, Lịch sử, Công nghệ công nghiệp"], ["X73", "Ngữ văn, Lịch sử, Công nghệ nông nghiệp"], ["X74", "Ngữ văn, Địa lí, Giáo dục KT&PL"], ["X75", "Ngữ văn, Địa lí, Tin học"], ["X76", "Ngữ văn, Địa lí, Công nghệ công nghiệp"], ["X77", "Ngữ văn, Địa lí, Công nghệ nông nghiệp"], ["X78", "Ngữ văn, Giáo dục KT&PL, Tiếng Anh"], ["X79", "Ngữ văn, Tiếng Anh, Tin học"], ["X80", "Ngữ văn, Tiếng Anh, Công nghệ công nghiệp"], ["X81", "Ngữ văn, Tiếng Anh, Công nghệ nông nghiệp"], ["X86", "Ngữ văn, Giáo dục KT&PL, Tiếng Pháp"], ["X87", "Ngữ văn, Tin học, Tiếng Pháp"], ["X90", "Ngữ văn, Giáo dục KT&PL, Tiếng Trung"], ["X94", "Ngữ văn, Giáo dục KT&PL, Tiếng Đức"], ["X98", "Ngữ văn, Giáo dục KT&PL, Tiếng Nhật"], ["Y03", "Ngữ văn, Giáo dục KT&PL, Tiếng Hàn"], ["Y04", "Ngữ văn, Tin học, Tiếng Hàn"], ["Y07", "Ngữ văn, Giáo dục KT&PL, Tin học"], ["Y08", "Ngữ văn, Giáo dục KT&PL, Công nghệ công nghiệp"], ["Y09", "Ngữ văn, Giáo dục KT&PL, Công nghệ nông nghiệp"], ["Y10", "Ngữ văn, Tin học, Công nghệ công nghiệp"], ["Y11", "Ngữ văn, Tin học, Công nghệ nông nghiệp"]]}, {"group": "Khối Năng khiếu & Đánh giá tư duy (H, V, M, N, S, T, R, K)", "items": [["H00", "Ngữ văn, Năng khiếu Vẽ Nghệ thuật 1, 2"], ["H01", "Toán, Ngữ văn, Vẽ Mỹ thuật"], ["H02", "Toán, Vẽ Hình họa mỹ thuật, Vẽ trang trí màu"], ["H04", "Toán, Tiếng Anh, Vẽ Năng khiếu"], ["H06", "Ngữ văn, Ngoại ngữ, Vẽ Mỹ thuật"], ["H07", "Toán, Vẽ Hình họa, Vẽ Trang trí"], ["H08", "Ngữ văn, Lịch sử, Vẽ Mỹ thuật"], ["H09", "Ngữ văn, Địa lí, Năng khiếu"], ["V00", "Toán, Vật lý, Vẽ Hình họa mỹ thuật"], ["V01", "Toán, Ngữ văn, Vẽ Hình họa mỹ thuật"], ["V02", "Toán, Tiếng Anh, Vẽ Mỹ thuật"], ["V03", "Toán, Hóa học, Vẽ Mỹ thuật"], ["V05", "Ngữ văn, Vật lý, Vẽ Mỹ thuật"], ["V06", "Toán, Địa lí, Vẽ Mỹ thuật"], ["V07", "Toán, Tiếng Đức, Vẽ Mỹ thuật"], ["V08", "Toán, Tiếng Nga, Vẽ Mỹ thuật"], ["V09", "Toán, Tiếng Nhật, Vẽ Mỹ thuật"], ["V10", "Toán, Tiếng Pháp, Vẽ Mỹ thuật"], ["V11", "Toán, Tiếng Trung, Vẽ Mỹ thuật"], ["M00", "Ngữ văn, Toán, Đọc diễn cảm, Hát"], ["M01", "Ngữ văn, Lịch sử, Năng khiếu"], ["M02", "Toán, Năng khiếu 1, Năng khiếu 2"], ["M03", "Ngữ văn, Năng khiếu 1, Năng khiếu 2"], ["M05", "Ngữ văn, Khoa học xã hội, Năng khiếu"], ["M06", "Ngữ văn, Toán, Năng khiếu Giáo dục mầm non"], ["M07", "Ngữ văn, Địa lí, Năng khiếu đọc diễn cảm và Hát"], ["M08", "Ngữ văn, Năng khiếu 1, Năng khiếu 2"], ["M09", "Toán, NK Mầm non 1 (kể chuyện, đọc), NK Mầm non 2 (Hát)"], ["M10", "Toán, Tiếng Anh, Năng khiếu 1"], ["M11", "Ngữ văn, Năng khiếu báo chí, Tiếng Anh"], ["M13", "Toán, Sinh học, Năng khiếu"], ["M14", "Ngữ văn, Năng khiếu báo chí, Toán"], ["N00", "Ngữ văn, Năng khiếu Âm nhạc 1, 2"], ["N01", "Ngữ văn, Xướng âm, Biểu diễn nghệ thuật"], ["N02", "Ngữ văn, Ký xướng âm, Hát/Nhạc cụ"], ["N05", "Ngữ văn, Xây dựng kịch bản sự kiện, Năng khiếu"], ["S00", "Ngữ văn, Năng khiếu Sân khấu Điện ảnh 1, 2"], ["T00", "Toán, Sinh học, Năng khiếu TDTT"], ["T01", "Toán, Ngữ văn, Năng khiếu TDTT"], ["T02", "Ngữ văn, Sinh học, Năng khiếu TDTT"], ["T03", "Ngữ văn, Địa lí, Năng khiếu TDTT"], ["T04", "Toán, Vật lý, Năng khiếu TDTT"], ["T05", "Ngữ văn, Giáo dục KT&PL, Năng khiếu TDTT"], ["T06", "Toán, Địa lí, Năng khiếu TDTT"], ["T07", "Ngữ văn, Địa lí, Năng khiếu TDTT"], ["T08", "Toán, Giáo dục KT&PL, Năng khiếu TDTT"], ["T09", "Ngữ văn, Lịch sử, Năng khiếu TDTT"], ["R00", "Ngữ văn, Lịch sử, Năng khiếu Báo chí"], ["R01", "Ngữ văn, Địa lí, Năng khiếu Biểu diễn nghệ thuật"], ["R02", "Ngữ văn, Toán, Năng khiếu Biểu diễn nghệ thuật"], ["R03", "Ngữ văn, Tiếng Anh, Năng khiếu Biểu diễn nghệ thuật"], ["R04", "Ngữ văn, Năng khiếu Biểu diễn nghệ thuật, Năng khiếu Kiến thức văn hóa"], ["R05", "Ngữ văn, Tiếng Anh, Năng khiếu Kiến thức truyền thông"], ["K00", "Đánh giá tư duy (ĐH Bách khoa Hà Nội)"], ["K01", "Toán, Tiếng Anh, Tin học / Đánh giá năng lực"]]}];

      (function initAuthAcademicPickers() {
        // 1. Grade segmented pills
        const gradeInput = document.getElementById('authGrade');
        const gradeBtns = document.querySelectorAll('[data-auth-grade]');
        const activeGradeCls = 'py-2 rounded-xl border-2 border-sky-500 bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-200 text-xs sm:text-sm font-extrabold shadow-sm transition-all';
        const idleGradeCls = 'py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 text-xs sm:text-sm font-bold hover:border-sky-300 transition-all';
        gradeBtns.forEach(btn => {
          btn.addEventListener('click', () => {
            const val = btn.dataset.authGrade;
            if (gradeInput) gradeInput.value = val;
            gradeBtns.forEach(b => { b.className = b.dataset.authGrade === val ? activeGradeCls : idleGradeCls; });
          });
        });

        // 2. Searchable Admission Combo Picker
        const comboInput = document.getElementById('authCombo');
        const trigger = document.getElementById('authComboTrigger');
        const badgeEl = document.getElementById('authComboBadge');
        const descEl = document.getElementById('authComboDesc');
        const chevronEl = document.getElementById('authComboChevron');
        const panel = document.getElementById('authComboPanel');
        const searchInput = document.getElementById('authComboSearch');
        const listEl = document.getElementById('authComboList');
        const popularBar = document.getElementById('authComboPopularBar');
        const groupBtns = document.querySelectorAll('[data-combo-group]');
        if (!comboInput || !trigger || !panel || !listEl) return;

        const groupKeys = ['A', 'B', 'C', 'D', 'XY', 'NK'];
        const allCombos = [];
        ADMISSION_COMBO_GROUPS.forEach((g, idx) => {
          const gKey = groupKeys[idx] || 'NK';
          g.items.forEach(([code, desc]) => {
            allCombos.push({ code, desc, groupKey: gKey, groupLabel: g.group });
          });
        });

        let activeGroup = 'ALL';
        const normalizeVi = (str) => String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

        function selectCombo(code) {
          const found = allCombos.find(c => c.code === code) || allCombos[1];
          if (!found) return;
          comboInput.value = found.code;
          if (badgeEl) badgeEl.textContent = found.code;
          if (descEl) descEl.textContent = found.desc;
          panel.classList.add('hidden');
          if (chevronEl) chevronEl.classList.remove('rotate-180');
          renderComboList();
        }

        function renderComboList() {
          const q = normalizeVi(searchInput ? searchInput.value.trim() : '');
          const currentVal = comboInput.value || 'A01';
          if (popularBar) popularBar.classList.toggle('hidden', Boolean(q) || activeGroup !== 'ALL');

          const filtered = allCombos.filter(c => {
            if (activeGroup !== 'ALL' && c.groupKey !== activeGroup) return false;
            if (!q) return true;
            return normalizeVi(c.code + ' ' + c.desc).includes(q);
          });

          if (!filtered.length) {
            listEl.innerHTML = `<div class="p-4 text-center text-xs text-slate-500 dark:text-slate-400">Không tìm thấy tổ hợp phù hợp với "<strong>${esc(searchInput.value.trim())}</strong>".</div>`;
            return;
          }

          listEl.innerHTML = filtered.map(c => {
            const isSel = c.code === currentVal;
            return `<button type="button" data-pick-combo="${esc(c.code)}" class="w-full px-3 py-2.5 flex items-center justify-between gap-2.5 text-left transition-colors ${isSel ? 'bg-sky-50/90 dark:bg-sky-950/50' : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'}">
              <div class="flex items-center gap-2.5 min-w-0">
                <span class="px-2 py-0.5 rounded-md font-mono text-xs font-extrabold shrink-0 ${isSel ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200'}">${esc(c.code)}</span>
                <span class="text-xs font-medium ${isSel ? 'text-sky-900 dark:text-sky-200 font-bold' : 'text-slate-700 dark:text-slate-300'} leading-snug">${esc(c.desc)}</span>
              </div>
              ${isSel ? '<span class="text-emerald-600 dark:text-emerald-400 font-extrabold text-sm shrink-0">✓</span>' : ''}
            </button>`;
          }).join('');

          listEl.querySelectorAll('[data-pick-combo]').forEach(btn => {
            btn.addEventListener('click', () => selectCombo(btn.dataset.pickCombo));
          });
        }

        trigger.addEventListener('click', () => {
          const opening = panel.classList.contains('hidden');
          panel.classList.toggle('hidden', !opening);
          if (chevronEl) chevronEl.classList.toggle('rotate-180', opening);
          if (opening) {
            renderComboList();
            if (searchInput) setTimeout(() => searchInput.focus(), 40);
          }
        });

        if (searchInput) {
          searchInput.addEventListener('input', renderComboList);
        }

        const activeGrpCls = 'px-2.5 py-1 rounded-full bg-sky-600 text-white whitespace-nowrap shrink-0 transition-colors';
        const idleGrpCls = 'px-2.5 py-1 rounded-full bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-sky-400 whitespace-nowrap shrink-0 transition-colors';
        groupBtns.forEach(btn => {
          btn.addEventListener('click', () => {
            activeGroup = btn.dataset.comboGroup || 'ALL';
            groupBtns.forEach(b => { b.className = b.dataset.comboGroup === activeGroup ? activeGrpCls : idleGrpCls; });
            renderComboList();
          });
        });

        document.querySelectorAll('[data-quick-combo]').forEach(btn => {
          btn.addEventListener('click', () => selectCombo(btn.dataset.quickCombo));
        });

        renderComboList();
      })();

      initTheme();
      updateHeaderUI();
      render();
      initMySqlBackend();
      function initPwaSupport() {
        const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
        if ('serviceWorker' in navigator && (location.protocol === 'https:' || isLocal)) {
          window.addEventListener('load', () => {
            navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
          });
        }
        const installBtn = document.getElementById('pwaInstallBtn');
        if (!installBtn) return;
        const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
        if (isStandalone) return;

        let deferredPrompt = null;
        const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
        if (isIos) {
          installBtn.classList.remove('hidden');
          installBtn.classList.add('inline-flex');
        }
        window.addEventListener('beforeinstallprompt', (e) => {
          e.preventDefault();
          deferredPrompt = e;
          installBtn.classList.remove('hidden');
          installBtn.classList.add('inline-flex');
        });
        installBtn.addEventListener('click', async () => {
          if (deferredPrompt) {
            deferredPrompt.prompt();
            try { await deferredPrompt.userChoice; } catch {}
            deferredPrompt = null;
            installBtn.classList.add('hidden');
            installBtn.classList.remove('inline-flex');
          } else if (isIos) {
            showToast('Trên iPhone/iPad: nhấn nút Chia sẻ (↑) rồi chọn "Thêm vào MH chính" để cài DKSCHOOL.', 'info');
          }
        });
        window.addEventListener('appinstalled', () => {
          deferredPrompt = null;
          installBtn.classList.add('hidden');
          installBtn.classList.remove('inline-flex');
          showToast('Đã cài đặt ứng dụng DKSCHOOL thành công!', 'success');
        });
      }

      initFirebaseCloud();
      function handleDeepLinkOnLoad() {
        try {
          const params = new URLSearchParams(location.search || '');
          const sheetParam = (params.get('sheet') || '').trim();
          if (sheetParam && /^https:\/\/script\.google\.com\//i.test(sheetParam)) {
            state.sheetWebhookUrl = sheetParam;
            safeSet(STORAGE_KEYS.SHEET_WEBHOOK_URL, sheetParam);
            showToast('Đã tự động kết nối bảng điểm Google Sheets của lớp!', 'success');
            updateSyncStatusBadge();
          }
          flushPendingSheetQueue();
          if (state.sheetWebhookUrl && /^https:\/\/script\.google\.com\//i.test(state.sheetWebhookUrl)) {
            pullSubmissionsFromGoogleSheet(true);
          }
          const roomCode = (params.get('room') || '').trim().toUpperCase();
          const examId = (params.get('exam') || '').trim();
          if (roomCode) {
            const inp = document.getElementById('quickRoomCodeInput');
            if (inp) inp.value = roomCode;
            setTimeout(() => joinExamRoomByCode(roomCode), 200);
          } else if (examId) {
            const target = getAllExams().find(e => e.id === examId);
            if (target) {
              setTimeout(() => startExam(target, 'practice'), 200);
            }
          }
        } catch {}
      }

      function updateSyncStatusBadge() {
        const el = document.getElementById('dkSyncStatusBadge');
        if (!el) return;
        if (!navigator.onLine) {
          el.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-400"></span><span>Chế độ Ngoại tuyến (Offline PWA)</span>';
        } else if (typeof mysqlApi !== 'undefined' && mysqlApi.ready) {
          el.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-400"></span><span>Đã kết nối Máy chủ Trường (MySQL)</span>';
        } else if (state.sheetWebhookUrl && /^https:\/\/script\.google\.com\//i.test(state.sheetWebhookUrl)) {
          el.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-400"></span><span>Đã ghép nối Google Sheets (2 chiều)</span>';
        } else {
          el.innerHTML = '<span class="w-2 h-2 rounded-full bg-sky-400"></span><span>Chế độ Web tĩnh / Cục bộ</span>';
        }
      }
      window.addEventListener('online', () => { updateSyncStatusBadge(); flushPendingSheetQueue(); });
      window.addEventListener('offline', updateSyncStatusBadge);

      function initAccessibilityEnhancements() {
        // Ensure modals have proper ARIA dialog semantics & Tab focus-trap
        document.querySelectorAll('[id$="Modal"]').forEach(m => {
          if (!m.getAttribute('role')) m.setAttribute('role', 'dialog');
          if (!m.getAttribute('aria-modal')) m.setAttribute('aria-modal', 'true');
        });
        document.addEventListener('keydown', (e) => {
          const openModals = Array.from(document.querySelectorAll('[role="dialog"]:not(.hidden)'));
          if (!openModals.length) return;
          const topModal = openModals[openModals.length - 1];
          if (e.key === 'Escape') {
            const closeBtn = topModal.querySelector('[data-close-modal], #closeAuthModal, #confirmCancelBtn, #dkPrintCloseBtn');
            if (closeBtn) closeBtn.click();
            return;
          }
          if (e.key === 'Tab') {
            const focusables = Array.from(topModal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'))
              .filter(el => el.offsetParent !== null);
            if (!focusables.length) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first.focus();
            }
          }
        });
      }

      initAccessibilityEnhancements();
      initPwaSupport();
      updateSyncStatusBadge();
      handleDeepLinkOnLoad();
    })();
