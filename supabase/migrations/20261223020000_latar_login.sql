-- Gambar latar halaman login (slider), diatur Bendahara / Super Admin di Master & Pengaturan.
-- Gambar disimpan sebagai data URL yang sudah diperkecil di browser (maks 6 gambar, 1,5 MB per gambar).
-- Fungsi kaskita_api di bawah sama dengan migration 20261223010000, kecuali:
--   * getPublicConfig dan getAppData memuat branding.loginBackgrounds (daftar ID berurutan);
--   * aksi publik getLoginBackground (satu gambar per permintaan);
--   * aksi admin addLoginBackgroundServer, deleteLoginBackgroundServer, moveLoginBackgroundServer.

create table if not exists kaskita.login_backgrounds (
  id text primary key,
  urutan integer not null default 0,
  gambar text not null,
  created_at timestamptz not null default now(),
  created_by text not null default ''
);
alter table kaskita.login_backgrounds enable row level security;
revoke all on kaskita.login_backgrounds from public, anon, authenticated;

create or replace function public.kaskita_api(p_action text, p_token text default '', p_args jsonb default '[]')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_args jsonb := coalesce(p_args, '[]'::jsonb);
  v_user kaskita.pegawai%rowtype;
  v_target kaskita.pegawai%rowtype;
  v_tx kaskita.transaksi%rowtype;
  v_payload jsonb;
  v_result jsonb;
  v_data jsonb;
  v_branding jsonb;
  v_user_json jsonb;
  v_employees jsonb;
  v_history jsonb;
  v_transactions jsonb;
  v_notifications jsonb;
  v_categories jsonb;
  v_periods text[];
  v_id text;
  v_username text;
  v_password text;
  v_role text;
  v_status text;
  v_type text;
  v_category text;
  v_amount integer;
  v_date date;
  v_period text;
  v_due integer;
  v_failures integer;
  v_image_bytes integer;
  v_is_bendahara boolean;
  v_is_super boolean;
  v_show_username boolean;
  v_now timestamptz := now();
  v_token text;
  v_old_kode text;
  v_rek jsonb;
  v_notif jsonb;
  v_note text;
  v_peg jsonb;
  v_riw jsonb;
  v_tx_input jsonb;
  v_new_employee_ids text[] := '{}';
  v_skipped jsonb := '[]'::jsonb;
  v_imported_pegawai jsonb := '[]'::jsonb;
  v_imported_riwayat jsonb := '[]'::jsonb;
  v_imported_transaksi jsonb := '[]'::jsonb;
begin
  if p_action = 'getPublicConfig' then
    select jsonb_build_object(
      'title', max(value) filter (where key = 'appTitle'),
      'subtitle', max(value) filter (where key = 'appSubtitle'),
      'logoLandscape', max(value) filter (where key = 'logoLandscapeId'),
      'logoSquare', max(value) filter (where key = 'logoSquareId'),
      'loginBackgrounds', (select coalesce(jsonb_agg(id order by urutan, created_at), '[]'::jsonb) from kaskita.login_backgrounds)
    ) into v_branding from kaskita.config;
    return jsonb_build_object('success', true, 'branding', v_branding);
  end if;

  -- Publik: gambar latar halaman login diambil satu per satu agar form login tampil cepat.
  if p_action = 'getLoginBackground' then
    select jsonb_build_object('success', true, 'id', b.id, 'gambar', b.gambar) into v_result
      from kaskita.login_backgrounds b where b.id = coalesce(v_args->>0, '');
    if v_result is null then perform kaskita.gagal('Gambar latar tidak ditemukan.', 'P1006'); end if;
    return v_result;
  end if;

  if p_action = 'loginUser' then
    v_username := lower(btrim(coalesce(v_args->>0, '')));
    v_password := coalesce(v_args->>1, '');
    if v_username = '' or v_password = '' then
      perform kaskita.gagal('Username dan kata sandi wajib diisi.');
    end if;
    select failures into v_failures from kaskita.login_attempts
      where username = v_username and blocked_until > v_now;
    if found then
      perform kaskita.gagal('Terlalu banyak percobaan gagal. Coba lagi dalam 5 menit.');
    end if;
    select * into v_user from kaskita.pegawai where lower(username) = v_username;
    if not found or not kaskita.cocok_sandi(v_password, v_user.password_hash) then
      insert into kaskita.login_attempts (username, failures, blocked_until)
      values (v_username, 1, null)
      on conflict (username) do update set
        failures = case when kaskita.login_attempts.blocked_until is not null
          and kaskita.login_attempts.blocked_until <= now() then 1
          else kaskita.login_attempts.failures + 1 end,
        blocked_until = case
          when kaskita.login_attempts.blocked_until is not null
            and kaskita.login_attempts.blocked_until <= now() then null
          when kaskita.login_attempts.failures + 1 >= 5 then now() + interval '5 minutes'
          else null end;
      return jsonb_build_object('success', false, 'code', 'VALIDATION', 'message', 'Username atau kata sandi salah.');
    end if;
    if not v_user.aktif then
      perform kaskita.gagal('Akun Anda nonaktif. Hubungi Bendahara.');
    end if;
    delete from kaskita.login_attempts where username = v_username;
    if v_user.password_hash like 'sha256$%' then
      update kaskita.pegawai
        set password_hash = extensions.crypt(v_password, extensions.gen_salt('bf', 12)), updated_at = now()
        where id = v_user.id;
    end if;
    v_token := encode(extensions.gen_random_bytes(32), 'hex');
    insert into kaskita.sessions (token_hash, pegawai_id, expires_at)
      values (kaskita.sidik(v_token), v_user.id, v_now + interval '6 hours');
    perform kaskita.auditkan(v_user, 'LOGIN', '');
    p_token := v_token;
    p_action := 'getAppData';
    -- Sandi bawaan dari versi Apps Script: halaman meminta pemakainya mengganti sandi.
    v_result := jsonb_build_object('success', true, 'token', v_token,
      'sandiBawaan', v_password in ('kas123', 'super2026') or v_user.wajib_ganti_sandi);
  end if;

  if p_action = 'logoutUser' then
    delete from kaskita.sessions where token_hash = kaskita.sidik(p_token);
    return jsonb_build_object('success', true);
  end if;

  select p.* into v_user
  from kaskita.sessions s
  join kaskita.pegawai p on p.id = s.pegawai_id
  where s.token_hash = kaskita.sidik(p_token) and s.expires_at > v_now and p.aktif
  for update of s;
  if not found then
    perform kaskita.gagal('Sesi berakhir. Silakan login kembali.', 'P1001');
  end if;
  update kaskita.sessions set expires_at = v_now + interval '6 hours'
    where token_hash = kaskita.sidik(p_token);

  v_is_super := position('Super Admin' in v_user.role) > 0;
  v_is_bendahara := position('Bendahara' in v_user.role) > 0 or v_is_super;

  if p_action = 'getAppData' then
    select jsonb_build_object(
      'title', max(value) filter (where key = 'appTitle'),
      'subtitle', max(value) filter (where key = 'appSubtitle'),
      'logoLandscape', max(value) filter (where key = 'logoLandscapeId'),
      'logoSquare', max(value) filter (where key = 'logoSquareId'),
      'loginBackgrounds', (select coalesce(jsonb_agg(id order by urutan, created_at), '[]'::jsonb) from kaskita.login_backgrounds)
    ) into v_branding from kaskita.config;

    v_show_username := v_is_bendahara;
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id,
      'username', case when v_show_username or p.id = v_user.id then p.username else '' end,
      'nama', p.nama,
      'jenjang', p.jenjang,
      'role', p.role,
      'aktif', p.aktif,
      'mulaiAktif', p.mulai_aktif
    ) order by p.nama), '[]'::jsonb) into v_employees from kaskita.pegawai p;

    select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'pegawaiId', r.pegawai_id, 'jenjang', r.jenjang,
      'mulai', r.mulai, 'ket', r.ket
    ) order by r.mulai), '[]'::jsonb) into v_history from kaskita.riwayat_jenjang r;

    select coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'tanggal', t.tanggal::text, 'tipe', t.tipe, 'kategori', t.kategori,
      'pegawaiId', coalesce(t.pegawai_id, ''), 'paidBy', t.paid_by,
      'periode', case when t.periode = '' then '[]'::jsonb
        else to_jsonb(string_to_array(t.periode, ',')) end,
      'nominal', t.nominal, 'metode', t.metode, 'keterangan', t.keterangan,
      'bukti', case when v_is_bendahara or t.pegawai_id = v_user.id or t.paid_by = v_user.id then t.bukti else '' end,
      'status', t.status,
      'catatan', case when v_is_bendahara or t.pegawai_id = v_user.id or t.paid_by = v_user.id then t.catatan else '' end,
      'createdAt', t.created_at::text
    ) order by t.created_at desc), '[]'::jsonb) into v_transactions from kaskita.transaksi t;

    select coalesce(jsonb_agg(jsonb_build_object(
      'id', n.id, 'target', n.target, 'judul', n.judul, 'pesan', n.pesan,
      'tanggal', n.tanggal::text, 'createdAt', n.created_at::text,
      'read', v_user.id = any(n.read_by)
    ) order by n.created_at desc), '[]'::jsonb) into v_notifications
    from (select * from kaskita.notifikasi n
      where n.target = 'ALL' or n.target = v_user.id or (n.target = 'BENDAHARA' and v_is_bendahara)
      order by n.created_at desc limit 60) n;

    select jsonb_build_object(
      'Pemasukan', coalesce(array_agg(nama order by nama) filter (where tipe = 'Pemasukan'), array[]::text[]),
      'Pengeluaran', coalesce(array_agg(nama order by nama) filter (where tipe = 'Pengeluaran'), array[]::text[])
    ) into v_categories from kaskita.kategori;

    select jsonb_build_object(
      'branding', v_branding,
      'rekening', jsonb_build_object(
        'bank', (select value from kaskita.config where key = 'rekBank'),
        'nomor', (select value from kaskita.config where key = 'rekNomor'),
        'nama', (select value from kaskita.config where key = 'rekNama'),
        'note', (select value from kaskita.config where key = 'rekNote')
      ),
      'dueDay', least(28, greatest(1, coalesce((select value::integer from kaskita.config where key = 'dueDay'), 10))),
      'refJenjang', coalesce((select jsonb_agg(jsonb_build_object(
        'kode', kode, 'short', short, 'label', label, 'nominal', nominal
      ) order by kode) from kaskita.jenjang), '[]'::jsonb),
      'refKategori', v_categories,
      'pegawai', v_employees,
      'riwayatJenjang', v_history,
      'transaksi', v_transactions,
      'notifikasi', v_notifications,
      'selectedPeriod', to_char(v_now at time zone 'Asia/Jakarta', 'YYYY-MM'),
      'pendingExcelPegawai', '[]'::jsonb,
      'pendingExcelPayments', '[]'::jsonb
    ) into v_data;
    v_user_json := jsonb_build_object(
      'id', v_user.id,
      'username', v_user.username,
      'nama', v_user.nama,
      'jenjang', v_user.jenjang,
      'role', v_user.role,
      'aktif', v_user.aktif,
      'mulaiAktif', v_user.mulai_aktif
    );
    return coalesce(v_result, '{}'::jsonb) || jsonb_build_object(
      'success', true, 'user', v_user_json, 'data', v_data
    );
  end if;

  if p_action = 'submitTransactionServer' then
    if jsonb_typeof(v_args->0) <> 'object' then perform kaskita.gagal('Data transaksi tidak valid.'); end if;
    v_payload := v_args->0;
    v_type := v_payload->>'tipe';
    if v_type not in ('Pemasukan', 'Pengeluaran') then perform kaskita.gagal('Tipe transaksi tidak valid.'); end if;
    v_category := kaskita.bersih(v_payload->>'kategori', 80);
    if not exists (select 1 from kaskita.kategori where tipe = v_type and nama = v_category) then
      perform kaskita.gagal('Kategori tidak terdaftar pada referensi transaksi.');
    end if;
    if coalesce(v_payload->>'nominal', '') !~ '^[0-9]{1,10}$' then perform kaskita.gagal('Nominal transaksi tidak valid.'); end if;
    v_amount := (v_payload->>'nominal')::integer;
    if v_amount <= 0 then perform kaskita.gagal('Nominal harus lebih dari 0.'); end if;
    if coalesce(v_payload->>'tanggal', '') !~ '^\d{4}-\d{2}-\d{2}$' then perform kaskita.gagal('Tanggal transaksi tidak valid.'); end if;
    v_date := (v_payload->>'tanggal')::date;
    v_id := coalesce(nullif(kaskita.bersih(v_payload->>'id', 60), ''), 'TX' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 18)));
    if exists (select 1 from kaskita.transaksi where id = v_id) then
      v_id := 'TX' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 18));
    end if;
    v_status := case when v_is_bendahara and v_payload->>'status' = 'Pending' then 'Pending'
      when v_is_bendahara then 'Approved' else 'Pending' end;
    v_periods := '{}';
    v_target := null;
    if v_type = 'Pemasukan' and v_category = 'Iuran Kas Bulanan' then
      if coalesce(v_payload->>'pegawaiId', '') = '' then perform kaskita.gagal('Pegawai tujuan wajib dipilih.'); end if;
      select * into v_target from kaskita.pegawai where id = v_payload->>'pegawaiId' and aktif
        and role <> 'Super Admin';
      if not found then perform kaskita.gagal('Pegawai tujuan tidak valid atau tidak wajib iuran.'); end if;
      if jsonb_typeof(v_payload->'periode') <> 'array' then perform kaskita.gagal('Pilih minimal 1 bulan iuran.'); end if;
      select coalesce(array_agg(distinct x order by x), '{}') into v_periods
      from jsonb_array_elements_text(v_payload->'periode') x
      where x ~ '^\d{4}-(0[1-9]|1[0-2])$';
      if cardinality(v_periods) = 0 then perform kaskita.gagal('Pilih minimal 1 bulan iuran.'); end if;
      if exists (select 1 from unnest(v_periods) p where p < v_target.mulai_aktif) then
        perform kaskita.gagal('Ada periode sebelum pegawai mulai aktif iuran.');
      end if;
      if not v_is_bendahara and coalesce(v_payload->>'bukti', '') = '' then
        perform kaskita.gagal('Foto bukti transfer wajib diunggah.');
      end if;
    elsif not v_is_bendahara then
      perform kaskita.gagal('Pegawai hanya dapat mengirim konfirmasi iuran kas.', 'P1003');
    end if;
    if coalesce(v_payload->>'bukti', '') <> '' then
      if v_payload->>'bukti' !~ '^data:image/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$' then
        perform kaskita.gagal('Format gambar tidak didukung.');
      end if;
      begin
        v_image_bytes := octet_length(decode(split_part(v_payload->>'bukti', ',', 2), 'base64'));
      exception when others then
        perform kaskita.gagal('Data gambar tidak valid.');
      end;
      if v_image_bytes > 5242880 then perform kaskita.gagal('Ukuran gambar melebihi 5 MB.'); end if;
    end if;
    insert into kaskita.transaksi (
      id, tanggal, tipe, kategori, pegawai_id, paid_by, periode, nominal, metode,
      keterangan, bukti, status, catatan, updated_by
    ) values (
      v_id, v_date, v_type, v_category,
      case when v_type = 'Pemasukan' and v_category = 'Iuran Kas Bulanan' then v_target.id else null end,
      v_user.id, array_to_string(v_periods, ','), v_amount,
      case when v_payload->>'metode' in ('Transfer', 'Tunai', 'Reimbursement') then v_payload->>'metode' else 'Transfer' end,
      coalesce(nullif(kaskita.bersih(v_payload->>'keterangan', 500), ''), v_category),
      coalesce(v_payload->>'bukti', ''), v_status,
      case when v_status = 'Approved' then 'Dicatat oleh ' || v_user.nama else '' end,
      v_user.id
    ) returning * into v_tx;
    if cardinality(v_periods) > 0 then
      begin
        insert into kaskita.payment_periods (pegawai_id, periode, transaksi_id)
        select v_target.id, p, v_id from unnest(v_periods) p;
      exception when unique_violation then
        perform kaskita.gagal('Sebagian periode sudah lunas atau menunggu verifikasi.', 'P1005');
      end;
    end if;
    if v_status = 'Pending' then
      insert into kaskita.notifikasi (id, target, judul, pesan, created_by)
      values ('N' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)),
        'BENDAHARA', 'Konfirmasi Transfer Baru',
        v_user.nama || ' mengirim konfirmasi pembayaran untuk ' || v_target.nama || ' periode ' ||
          array_to_string(v_periods, ', ') || '.', v_user.id);
    end if;
    perform kaskita.auditkan(v_user, 'TAMBAH_TRANSAKSI', v_id || ' | ' || v_type || ' | ' || v_category || ' | ' || v_amount || ' | ' || v_status);
    return jsonb_build_object('success', true, 'tx', jsonb_build_object(
      'id', v_tx.id, 'tanggal', v_tx.tanggal::text, 'tipe', v_tx.tipe, 'kategori', v_tx.kategori,
      'pegawaiId', coalesce(v_tx.pegawai_id, ''), 'paidBy', v_tx.paid_by, 'periode', to_jsonb(v_periods),
      'nominal', v_tx.nominal, 'metode', v_tx.metode, 'keterangan', v_tx.keterangan,
      'bukti', v_tx.bukti, 'status', v_tx.status, 'catatan', v_tx.catatan, 'createdAt', v_tx.created_at::text
    ));
  end if;

  if p_action = 'updateTransactionStatusServer' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    select * into v_tx from kaskita.transaksi where id = v_args->>0 for update;
    if not found then perform kaskita.gagal('Transaksi tidak ditemukan.', 'P1006'); end if;
    v_status := v_args->>1;
    if v_status not in ('Approved', 'Rejected') then perform kaskita.gagal('Status tidak valid.'); end if;
    if v_tx.status <> 'Pending' then perform kaskita.gagal('Transaksi ini sudah diproses (' || v_tx.status || ').', 'P1005'); end if;
    v_note := coalesce(nullif(kaskita.bersih(v_args->>2, 300), ''),
      case when v_status = 'Approved' then 'Disetujui oleh ' || v_user.nama else 'Ditolak' end);
    update kaskita.transaksi set status = v_status, catatan = v_note, updated_at = v_now, updated_by = v_user.id
      where id = v_tx.id returning * into v_tx;
    if v_status = 'Rejected' then delete from kaskita.payment_periods where transaksi_id = v_tx.id; end if;
    if coalesce(v_tx.pegawai_id, '') <> '' then
      insert into kaskita.notifikasi (id, target, judul, pesan, created_by)
      values ('N' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)), v_tx.pegawai_id,
        case when v_status = 'Approved' then 'Pembayaran Iuran Disetujui ✓' else 'Konfirmasi Pembayaran Ditolak' end,
        'Konfirmasi periode ' || v_tx.periode || ' sebesar Rp ' || to_char(v_tx.nominal, 'FM999G999G999G990') ||
        case when v_status = 'Approved' then ' telah diverifikasi Bendahara.' else ' ditolak. Catatan: ' || v_note end, v_user.id);
    end if;
    if v_tx.paid_by <> coalesce(v_tx.pegawai_id, '') then
      insert into kaskita.notifikasi (id, target, judul, pesan, created_by)
      values ('N' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)), v_tx.paid_by,
        case when v_status = 'Approved' then 'Pembayaran Iuran Disetujui ✓' else 'Konfirmasi Pembayaran Ditolak' end,
        'Konfirmasi periode ' || v_tx.periode || ' sebesar Rp ' || to_char(v_tx.nominal, 'FM999G999G999G990') ||
        case when v_status = 'Approved' then ' telah diverifikasi Bendahara.' else ' ditolak. Catatan: ' || v_note end, v_user.id);
    end if;
    perform kaskita.auditkan(v_user, 'VERIFIKASI_TRANSAKSI', v_tx.id || ' -> ' || v_status);
    return jsonb_build_object('success', true, 'tx', jsonb_build_object(
      'id', v_tx.id, 'tanggal', v_tx.tanggal::text, 'tipe', v_tx.tipe, 'kategori', v_tx.kategori,
      'pegawaiId', coalesce(v_tx.pegawai_id, ''), 'paidBy', v_tx.paid_by,
      'periode', case when v_tx.periode = '' then '[]'::jsonb else to_jsonb(string_to_array(v_tx.periode, ',')) end,
      'nominal', v_tx.nominal, 'metode', v_tx.metode, 'keterangan', v_tx.keterangan, 'bukti', v_tx.bukti,
      'status', v_tx.status, 'catatan', v_tx.catatan, 'createdAt', v_tx.created_at::text
    ));
  end if;

  if p_action = 'getBuktiImage' then
    select * into v_tx from kaskita.transaksi where id = v_args->>0;
    if not found or v_tx.bukti = '' then perform kaskita.gagal('Bukti tidak ditemukan.', 'P1006'); end if;
    if not v_is_bendahara and coalesce(v_tx.pegawai_id, '') <> v_user.id and v_tx.paid_by <> v_user.id then
      perform kaskita.gagal('Anda tidak berhak melihat bukti ini.', 'P1003');
    end if;
    return jsonb_build_object('success', true, 'dataUrl', v_tx.bukti);
  end if;

  if p_action = 'savePegawaiServer' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    v_peg := coalesce(v_args->0, '{}'::jsonb);
    v_username := btrim(coalesce(v_peg->>'username', ''));
    v_password := coalesce(v_peg->>'password', '');
    v_role := case when v_peg->>'role' in ('Pegawai', 'Pegawai, Bendahara', 'Super Admin') then v_peg->>'role' else 'Pegawai' end;
    if v_username !~ '^[A-Za-z0-9._@-]{3,60}$' then perform kaskita.gagal('Username/NIP harus 3-60 karakter yang valid.'); end if;
    if length(v_password) < 4 then perform kaskita.gagal('Password minimal 4 karakter.'); end if;
    if kaskita.bersih(v_peg->>'nama', 120) = '' then perform kaskita.gagal('Nama pegawai wajib diisi.'); end if;
    if v_role = 'Super Admin' and not v_is_super then perform kaskita.gagal('Hanya Super Admin yang dapat membuat akun Super Admin.', 'P1003'); end if;
    if not exists (select 1 from kaskita.jenjang where kode = upper(coalesce(v_peg->>'jenjang', ''))) then
      perform kaskita.gagal('Kode jenjang tidak dikenal.');
    end if;
    if exists (select 1 from kaskita.pegawai where lower(username) = lower(v_username)) then
      perform kaskita.gagal('Username sudah terdaftar.', 'P1005');
    end if;
    v_id := coalesce(nullif(v_peg->>'id', ''), 'P' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 18)));
    if exists (select 1 from kaskita.pegawai where id = v_id) then
      v_id := 'P' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 18));
    end if;
    v_period := coalesce(nullif(v_peg->>'mulaiAktif', ''), to_char(v_now at time zone 'Asia/Jakarta', 'YYYY-MM'));
    if v_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then perform kaskita.gagal('Bulan mulai aktif tidak valid.'); end if;
    insert into kaskita.pegawai (id, username, password_hash, nama, jenjang, role, mulai_aktif)
    values (v_id, v_username, extensions.crypt(v_password, extensions.gen_salt('bf', 12)),
      kaskita.bersih(v_peg->>'nama', 120), upper(v_peg->>'jenjang'), v_role, v_period);
    if v_role <> 'Super Admin' then
      v_riw := coalesce(v_args->1, '{}'::jsonb);
      v_old_kode := coalesce(nullif(v_riw->>'id', ''), 'RJ' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 18)));
      insert into kaskita.riwayat_jenjang (id, pegawai_id, jenjang, mulai, ket, created_by)
      values (v_old_kode, v_id, upper(v_peg->>'jenjang'), v_period,
        coalesce(nullif(kaskita.bersih(v_riw->>'ket', 200), ''), 'Penempatan Awal'), v_user.id);
      v_data := jsonb_build_object('id', v_old_kode, 'pegawaiId', v_id,
        'jenjang', upper(v_peg->>'jenjang'), 'mulai', v_period,
        'ket', coalesce(nullif(kaskita.bersih(v_riw->>'ket', 200), ''), 'Penempatan Awal'));
    else
      v_data := null;
    end if;
    perform kaskita.auditkan(v_user, 'TAMBAH_PEGAWAI', v_id || ' | ' || v_username || ' | ' || (v_peg->>'nama') || ' | ' || v_role);
    return jsonb_build_object('success', true, 'pegawai', jsonb_build_object(
      'id', v_id, 'username', v_username, 'nama', kaskita.bersih(v_peg->>'nama', 120),
      'jenjang', upper(v_peg->>'jenjang'), 'role', v_role, 'aktif', true, 'mulaiAktif', v_period
    ), 'riwayat', v_data);
  end if;

  if p_action = 'togglePegawaiAktifServer' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    select * into v_target from kaskita.pegawai where id = v_args->>0 for update;
    if not found then perform kaskita.gagal('Pegawai tidak ditemukan.', 'P1006'); end if;
    if v_target.id = v_user.id and coalesce((v_args->>1)::boolean, false) = false then
      perform kaskita.gagal('Tidak dapat menonaktifkan akun sendiri.', 'P1003');
    end if;
    if v_target.role = 'Super Admin' and not v_is_super then
      perform kaskita.gagal('Hanya Super Admin yang dapat mengubah akun Super Admin.', 'P1003');
    end if;
    update kaskita.pegawai set aktif = coalesce((v_args->>1)::boolean, false), updated_at = v_now where id = v_target.id;
    if not coalesce((v_args->>1)::boolean, false) then delete from kaskita.sessions where pegawai_id = v_target.id; end if;
    perform kaskita.auditkan(v_user, 'UBAH_STATUS_PEGAWAI', v_target.id || ' -> ' || coalesce(v_args->>1, 'false'));
    return jsonb_build_object('success', true, 'aktif', coalesce((v_args->>1)::boolean, false));
  end if;

  if p_action = 'addRiwayatJenjangServer' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    v_riw := coalesce(v_args->0, '{}'::jsonb);
    select * into v_target from kaskita.pegawai where id = v_riw->>'pegawaiId';
    if not found then perform kaskita.gagal('Pegawai tidak ditemukan.', 'P1006'); end if;
    if v_target.role = 'Super Admin' then perform kaskita.gagal('Super Admin tidak memiliki jenjang iuran.'); end if;
    v_role := upper(coalesce(v_riw->>'jenjang', ''));
    if not exists (select 1 from kaskita.jenjang where kode = v_role) then perform kaskita.gagal('Kode jenjang tidak dikenal.'); end if;
    v_period := coalesce(v_riw->>'mulai', '');
    if v_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then perform kaskita.gagal('Bulan berlaku tidak valid.'); end if;
    v_id := coalesce(nullif(v_riw->>'id', ''), 'RJ' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 18)));
    if exists (select 1 from kaskita.riwayat_jenjang where id = v_id) then v_id := 'RJ' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 18)); end if;
    insert into kaskita.riwayat_jenjang (id, pegawai_id, jenjang, mulai, ket, created_by)
      values (v_id, v_target.id, v_role, v_period, coalesce(nullif(kaskita.bersih(v_riw->>'ket', 200), ''), 'Perubahan Jenjang'), v_user.id);
    update kaskita.pegawai set jenjang = v_role, updated_at = v_now where id = v_target.id;
    perform kaskita.auditkan(v_user, 'KENAIKAN_JENJANG', v_target.id || ' -> ' || v_role || ' mulai ' || v_period);
    return jsonb_build_object('success', true, 'riwayat', jsonb_build_object(
      'id', v_id, 'pegawaiId', v_target.id, 'jenjang', v_role, 'mulai', v_period,
      'ket', coalesce(nullif(kaskita.bersih(v_riw->>'ket', 200), ''), 'Perubahan Jenjang')
    ));
  end if;

  if p_action = 'saveJenjangServer' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    v_peg := coalesce(v_args->0, '{}'::jsonb);
    v_role := upper(btrim(coalesce(v_peg->>'kode', '')));
    if v_role !~ '^[A-Z0-9_-]{1,10}$' then perform kaskita.gagal('Kode jenjang tidak valid.'); end if;
    if kaskita.bersih(v_peg->>'short', 40) = '' or kaskita.bersih(v_peg->>'label', 100) = '' then
      perform kaskita.gagal('Nama singkat dan nama lengkap jenjang wajib diisi.');
    end if;
    if coalesce(v_peg->>'nominal', '') !~ '^[0-9]{1,10}$' then perform kaskita.gagal('Nominal jenjang tidak valid.'); end if;
    v_amount := (v_peg->>'nominal')::integer;
    v_old_kode := v_args->>1;
    if v_old_kode = 'add' then
      insert into kaskita.jenjang (kode, short, label, nominal)
        values (v_role, kaskita.bersih(v_peg->>'short', 40), kaskita.bersih(v_peg->>'label', 100), v_amount);
    else
      if upper(coalesce(v_old_kode, '')) <> v_role then perform kaskita.gagal('Kode jenjang tidak boleh diubah.'); end if;
      update kaskita.jenjang set short = kaskita.bersih(v_peg->>'short', 40),
        label = kaskita.bersih(v_peg->>'label', 100), nominal = v_amount where kode = v_role;
      if not found then perform kaskita.gagal('Jenjang tidak ditemukan.', 'P1006'); end if;
    end if;
    perform kaskita.auditkan(v_user, 'SIMPAN_JENJANG', v_role || ' | ' || (v_peg->>'label') || ' | ' || v_amount);
    return jsonb_build_object('success', true, 'jenjang', jsonb_build_object(
      'kode', v_role, 'short', kaskita.bersih(v_peg->>'short', 40),
      'label', kaskita.bersih(v_peg->>'label', 100), 'nominal', v_amount
    ));
  end if;

  if p_action = 'saveRekeningServer' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    v_rek := coalesce(v_args->0, '{}'::jsonb);
    if kaskita.bersih(v_rek->>'bank', 80) = '' or kaskita.bersih(v_rek->>'nomor', 60) = '' or kaskita.bersih(v_rek->>'nama', 120) = '' then
      perform kaskita.gagal('Bank, nomor, dan atas nama rekening wajib diisi.');
    end if;
    insert into kaskita.config (key, value) values
      ('rekBank', kaskita.bersih(v_rek->>'bank', 80)),
      ('rekNomor', kaskita.bersih(v_rek->>'nomor', 60)),
      ('rekNama', kaskita.bersih(v_rek->>'nama', 120)),
      ('rekNote', kaskita.bersih(v_rek->>'note', 300)),
      ('dueDay', least(28, greatest(1, coalesce((v_args->>1)::integer, 10)))::text)
    on conflict (key) do update set value = excluded.value;
    perform kaskita.auditkan(v_user, 'SIMPAN_REKENING', (v_rek->>'bank') || ' ' || (v_rek->>'nomor'));
    return jsonb_build_object('success', true);
  end if;

  if p_action = 'addKategoriServer' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    v_type := v_args->>0;
    v_category := kaskita.bersih(v_args->>1, 80);
    if v_type not in ('Pemasukan', 'Pengeluaran') or v_category = '' then perform kaskita.gagal('Tipe atau nama kategori tidak valid.'); end if;
    insert into kaskita.kategori (tipe, nama) values (v_type, v_category);
    perform kaskita.auditkan(v_user, 'TAMBAH_KATEGORI', v_type || ' | ' || v_category);
    return jsonb_build_object('success', true);
  end if;

  if p_action = 'saveBrandingServer' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    insert into kaskita.config (key, value) values
      ('appTitle', coalesce(nullif(kaskita.bersih(v_args->>0, 60), ''), 'KasKita')),
      ('appSubtitle', coalesce(nullif(kaskita.bersih(v_args->>1, 120), ''), 'Uang Kas Kantor & Jenjang'))
    on conflict (key) do update set value = excluded.value;
    perform kaskita.auditkan(v_user, 'SIMPAN_BRANDING', (v_args->>0) || ' | ' || (v_args->>1));
    return jsonb_build_object('success', true);
  end if;

  if p_action = 'saveLogoServer' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    v_type := v_args->>0;
    v_category := v_args->>1;
    if v_type not in ('landscape', 'square') then perform kaskita.gagal('Slot logo tidak valid.'); end if;
    if v_category !~ '^data:image/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$' then
      perform kaskita.gagal('Format gambar tidak didukung.');
    end if;
    begin
      v_image_bytes := octet_length(decode(split_part(v_category, ',', 2), 'base64'));
    exception when others then
      perform kaskita.gagal('Data gambar tidak valid.');
    end;
    if v_image_bytes > 5242880 then perform kaskita.gagal('Ukuran gambar melebihi 5 MB.'); end if;
    insert into kaskita.config (key, value) values
      (case when v_type = 'landscape' then 'logoLandscapeId' else 'logoSquareId' end, v_category)
    on conflict (key) do update set value = excluded.value;
    perform kaskita.auditkan(v_user, 'UPLOAD_LOGO', v_type);
    return jsonb_build_object('success', true);
  end if;

  if p_action = 'resetLogosServer' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    update kaskita.config set value = '' where key in ('logoLandscapeId', 'logoSquareId');
    perform kaskita.auditkan(v_user, 'RESET_LOGO', '');
    return jsonb_build_object('success', true);
  end if;

  if p_action = 'sendNotifServer' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    v_notif := coalesce(v_args->0, '{}'::jsonb);
    v_role := coalesce(v_notif->>'target', 'ALL');
    if v_role not in ('ALL', 'BENDAHARA') and not exists (select 1 from kaskita.pegawai where id = v_role) then v_role := 'ALL'; end if;
    v_note := kaskita.bersih(v_notif->>'judul', 150);
    v_category := kaskita.bersih(v_notif->>'pesan', 1000);
    if v_note = '' or v_category = '' then perform kaskita.gagal('Judul dan isi notifikasi wajib diisi.'); end if;
    v_id := 'N' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20));
    insert into kaskita.notifikasi (id, target, judul, pesan, created_by)
      values (v_id, v_role, v_note, v_category, v_user.id);
    perform kaskita.auditkan(v_user, 'KIRIM_NOTIF', v_role || ' | ' || v_note);
    return jsonb_build_object('success', true, 'notif', jsonb_build_object(
      'id', v_id, 'target', v_role, 'judul', v_note, 'pesan', v_category,
      'tanggal', (v_now at time zone 'Asia/Jakarta')::date::text, 'read', false
    ));
  end if;

  if p_action = 'markNotifsReadServer' then
    update kaskita.notifikasi set read_by = array_append(read_by, v_user.id)
    where (target = 'ALL' or target = v_user.id or (target = 'BENDAHARA' and v_is_bendahara))
      and not (v_user.id = any(read_by));
    get diagnostics v_failures = row_count;
    return jsonb_build_object('success', true, 'updated', v_failures);
  end if;

  if p_action = 'syncBulkImportExcel' then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    if jsonb_array_length(coalesce(v_args->0, '[]'::jsonb)) > 1000
      or jsonb_array_length(coalesce(v_args->2, '[]'::jsonb)) > 3000 then
      perform kaskita.gagal('Data terlalu banyak untuk sekali import. Pecah file Excel Anda.');
    end if;
    for v_peg in select value from jsonb_array_elements(coalesce(v_args->0, '[]'::jsonb)) loop
      begin
        if exists (select 1 from kaskita.pegawai where lower(username) = lower(btrim(v_peg->>'username'))) then
          v_skipped := v_skipped || jsonb_build_array(coalesce(v_peg->>'username', '?') || ': sudah terdaftar');
          continue;
        end if;
        v_role := case when v_peg->>'role' in ('Pegawai', 'Pegawai, Bendahara', 'Super Admin') then v_peg->>'role' else 'Pegawai' end;
        if v_role = 'Super Admin' and not v_is_super then
          v_skipped := v_skipped || jsonb_build_array(v_peg->>'username' || ': hanya Super Admin yang dapat membuat akun Super Admin');
          continue;
        end if;
        if length(coalesce(v_peg->>'password', '')) < 4 or
          (v_peg->>'username') !~ '^[A-Za-z0-9._@-]{3,60}$' or
          not exists (select 1 from kaskita.jenjang where kode = upper(v_peg->>'jenjang')) then
          v_skipped := v_skipped || jsonb_build_array(v_peg->>'username' || ': data pegawai tidak valid');
          continue;
        end if;
        v_id := coalesce(nullif(v_peg->>'id', ''), 'P' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 18)));
        insert into kaskita.pegawai (id, username, password_hash, nama, jenjang, role, mulai_aktif)
        values (v_id, btrim(v_peg->>'username'), extensions.crypt(v_peg->>'password', extensions.gen_salt('bf', 12)),
          kaskita.bersih(v_peg->>'nama', 120), upper(v_peg->>'jenjang'), v_role,
          coalesce(v_peg->>'mulaiAktif', to_char(v_now at time zone 'Asia/Jakarta', 'YYYY-MM')));
        v_new_employee_ids := array_append(v_new_employee_ids, v_id);
        v_imported_pegawai := v_imported_pegawai || jsonb_build_array(jsonb_build_object(
          'id', v_id, 'username', v_peg->>'username', 'nama', kaskita.bersih(v_peg->>'nama', 120),
          'jenjang', upper(v_peg->>'jenjang'), 'role', v_role, 'aktif', true,
          'mulaiAktif', coalesce(v_peg->>'mulaiAktif', to_char(v_now at time zone 'Asia/Jakarta', 'YYYY-MM'))
        ));
      exception when unique_violation then
        v_skipped := v_skipped || jsonb_build_array(coalesce(v_peg->>'username', '?') || ': username sudah terdaftar');
      end;
    end loop;
    for v_tx_input in select value from jsonb_array_elements(coalesce(v_args->2, '[]'::jsonb)) loop
      begin
        v_type := coalesce(v_tx_input->>'kategori', '');
        v_amount := greatest(0, coalesce((v_tx_input->>'nominal')::integer, 0));
        if v_amount <= 0 or coalesce(v_tx_input->>'tanggal', '') !~ '^\d{4}-\d{2}-\d{2}$' then
          v_skipped := v_skipped || jsonb_build_array(coalesce(v_tx_input->>'keterangan', 'transaksi') || ': nominal/tanggal tidak valid');
          continue;
        end if;
        v_id := coalesce(nullif(v_tx_input->>'id', ''), 'TX' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 18)));
        v_periods := '{}';
        v_target := null;
        if v_type <> 'Saldo Awal Kas' then
          select * into v_target from kaskita.pegawai where id = v_tx_input->>'pegawaiId' and aktif and role <> 'Super Admin';
          if not found then
            v_skipped := v_skipped || jsonb_build_array(coalesce(v_tx_input->>'keterangan', 'transaksi') || ': pegawai tidak valid');
            continue;
          end if;
          if jsonb_typeof(v_tx_input->'periode') = 'array' then
            select coalesce(array_agg(distinct x order by x), '{}') into v_periods
              from jsonb_array_elements_text(v_tx_input->'periode') x where x ~ '^\d{4}-(0[1-9]|1[0-2])$';
          end if;
          if cardinality(v_periods) = 0 then
            v_skipped := v_skipped || jsonb_build_array(coalesce(v_tx_input->>'keterangan', 'transaksi') || ': periode kosong');
            continue;
          end if;
          if exists (select 1 from kaskita.payment_periods where pegawai_id = v_target.id and periode = any(v_periods)) then
            v_skipped := v_skipped || jsonb_build_array(v_target.nama || ': periode sudah tercatat');
            continue;
          end if;
        end if;
        insert into kaskita.transaksi (id, tanggal, tipe, kategori, pegawai_id, paid_by, periode, nominal, metode,
          keterangan, status, catatan, updated_by)
        values (v_id, (v_tx_input->>'tanggal')::date, 'Pemasukan', v_type,
          case when v_type = 'Saldo Awal Kas' then null else v_target.id end, v_user.id,
          array_to_string(v_periods, ','), v_amount, 'Transfer',
          coalesce(nullif(kaskita.bersih(v_tx_input->>'keterangan', 500), ''), 'Import Excel'),
          'Approved', 'Import Excel oleh ' || v_user.nama, v_user.id)
        returning * into v_tx;
        if cardinality(v_periods) > 0 then
          insert into kaskita.payment_periods (pegawai_id, periode, transaksi_id)
            select v_target.id, p, v_id from unnest(v_periods) p;
        end if;
        v_imported_transaksi := v_imported_transaksi || jsonb_build_array(jsonb_build_object(
          'id', v_tx.id, 'tanggal', v_tx.tanggal::text, 'tipe', v_tx.tipe, 'kategori', v_tx.kategori,
          'pegawaiId', coalesce(v_tx.pegawai_id, ''), 'paidBy', v_tx.paid_by, 'periode', to_jsonb(v_periods),
          'nominal', v_tx.nominal, 'metode', v_tx.metode, 'keterangan', v_tx.keterangan, 'bukti', '',
          'status', v_tx.status, 'catatan', v_tx.catatan, 'createdAt', v_tx.created_at::text
        ));
      exception when unique_violation then
        v_skipped := v_skipped || jsonb_build_array(coalesce(v_tx_input->>'keterangan', 'transaksi') || ': periode atau ID duplikat');
      end;
    end loop;
    for v_riw in select value from jsonb_array_elements(coalesce(v_args->1, '[]'::jsonb)) loop
      if v_riw->>'pegawaiId' = any(v_new_employee_ids) then
        select * into v_target from kaskita.pegawai where id = v_riw->>'pegawaiId';
        v_id := 'RJ' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 18));
        insert into kaskita.riwayat_jenjang (id, pegawai_id, jenjang, mulai, ket, created_by)
          values (v_id, v_target.id, v_target.jenjang, v_target.mulai_aktif, 'Import Excel', v_user.id);
        v_imported_riwayat := v_imported_riwayat || jsonb_build_array(jsonb_build_object(
          'id', v_id,
          'pegawaiId', v_target.id, 'jenjang', v_target.jenjang, 'mulai', v_target.mulai_aktif, 'ket', 'Import Excel'
        ));
      end if;
    end loop;
    perform kaskita.auditkan(v_user, 'IMPORT_EXCEL',
      jsonb_array_length(v_imported_pegawai) || ' pegawai, ' ||
      jsonb_array_length(v_imported_transaksi) || ' transaksi, ' ||
      jsonb_array_length(v_skipped) || ' dilewati');
    return jsonb_build_object('success', true, 'pegawai', v_imported_pegawai, 'riwayat', v_imported_riwayat,
      'transaksi', v_imported_transaksi, 'skipped', v_skipped);
  end if;

  if p_action = 'changePasswordServer' then
    declare
      v_lama text := coalesce(v_args->>0, '');
      v_baru text := coalesce(v_args->>1, '');
      v_kunci text := lower(v_user.username);
    begin
      if exists (select 1 from kaskita.login_attempts where username = v_kunci and blocked_until > v_now) then
        perform kaskita.gagal('Terlalu banyak percobaan gagal. Coba lagi dalam 5 menit.');
      end if;
      if not kaskita.cocok_sandi(v_lama, v_user.password_hash) then
        insert into kaskita.login_attempts (username, failures, blocked_until)
        values (v_kunci, 1, null)
        on conflict (username) do update set
          failures = case when kaskita.login_attempts.blocked_until is not null
            and kaskita.login_attempts.blocked_until <= now() then 1
            else kaskita.login_attempts.failures + 1 end,
          blocked_until = case
            when kaskita.login_attempts.blocked_until is not null
              and kaskita.login_attempts.blocked_until <= now() then null
            when kaskita.login_attempts.failures + 1 >= 5 then now() + interval '5 minutes'
            else null end;
        return jsonb_build_object('success', false, 'code', 'VALIDATION', 'message', 'Kata sandi lama salah.');
      end if;
      if char_length(v_baru) < 8 then
        perform kaskita.gagal('Kata sandi baru minimal 8 karakter.');
      end if;
      if octet_length(v_baru) > 72 then
        perform kaskita.gagal('Kata sandi baru terlalu panjang (maksimal 72 karakter).');
      end if;
      if v_baru = v_lama then
        perform kaskita.gagal('Kata sandi baru harus berbeda dari kata sandi lama.');
      end if;
      if lower(v_baru) in ('kas123', 'super2026', '12345678', '123456789', 'password', 'kaskita123')
        or lower(v_baru) = v_kunci then
        perform kaskita.gagal('Kata sandi baru terlalu mudah ditebak. Pilih yang lain.');
      end if;
      update kaskita.pegawai
        set password_hash = extensions.crypt(v_baru, extensions.gen_salt('bf', 12)), wajib_ganti_sandi = false,
          updated_at = now()
        where id = v_user.id;
      -- Sesi di perangkat lain ditutup; sesi yang sedang dipakai tetap berlaku.
      delete from kaskita.sessions where pegawai_id = v_user.id and token_hash <> kaskita.sidik(p_token);
      delete from kaskita.login_attempts where username = v_kunci;
      perform kaskita.auditkan(v_user, 'GANTI_SANDI', '');
      return jsonb_build_object('success', true, 'message', 'Kata sandi berhasil diganti.');
    end;
  end if;

  if p_action = 'resetPasswordPegawaiServer' then
    if not v_is_super then perform kaskita.gagal('Akses ditolak: khusus Super Admin.', 'P1003'); end if;
    select * into v_target from kaskita.pegawai where id = coalesce(v_args->>0, '') for update;
    if not found then perform kaskita.gagal('Pegawai tidak ditemukan.', 'P1006'); end if;
    if v_target.id = v_user.id then
      perform kaskita.gagal('Untuk akun Anda sendiri, gunakan menu Ganti Kata Sandi.', 'P1003');
    end if;
    -- Sandi sementara 4 blok x 4 huruf, tanpa huruf yang mirip (0/O, 1/l/I).
    select string_agg(
             substr('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789', get_byte(b, i) % 55 + 1, 1)
             || case when i in (3, 7, 11) then '-' else '' end, '' order by i)
      into v_password
      from (select extensions.gen_random_bytes(16) as b) r, generate_series(0, 15) as i;
    update kaskita.pegawai
      set password_hash = extensions.crypt(v_password, extensions.gen_salt('bf', 12)), wajib_ganti_sandi = true,
        updated_at = v_now
      where id = v_target.id;
    delete from kaskita.sessions where pegawai_id = v_target.id;
    delete from kaskita.login_attempts where username = lower(v_target.username);
    perform kaskita.auditkan(v_user, 'RESET_SANDI', v_target.id || ' ' || v_target.username);
    return jsonb_build_object('success', true, 'pegawaiId', v_target.id, 'username', v_target.username,
      'nama', v_target.nama, 'sandiSementara', v_password);
  end if;

  if p_action in ('addLoginBackgroundServer', 'deleteLoginBackgroundServer', 'moveLoginBackgroundServer') then
    if not v_is_bendahara then perform kaskita.gagal('Akses ditolak: khusus Bendahara / Super Admin.', 'P1003'); end if;
    declare
      v_gambar text;
      v_bytes integer;
      v_urutan integer;
      v_tetangga kaskita.login_backgrounds%rowtype;
      v_ini kaskita.login_backgrounds%rowtype;
    begin
      if p_action = 'addLoginBackgroundServer' then
        v_gambar := coalesce(v_args->>0, '');
        if (select count(*) from kaskita.login_backgrounds) >= 6 then
          perform kaskita.gagal('Maksimal 6 gambar latar. Hapus salah satu terlebih dahulu.');
        end if;
        if v_gambar !~ '^data:image/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+={0,2}$' then
          perform kaskita.gagal('Format gambar tidak didukung (gunakan JPG, PNG, atau WEBP).');
        end if;
        begin
          v_bytes := octet_length(decode(split_part(v_gambar, ',', 2), 'base64'));
        exception when others then
          perform kaskita.gagal('Data gambar tidak valid.');
        end;
        if v_bytes > 1572864 then perform kaskita.gagal('Ukuran gambar latar melebihi 1,5 MB setelah diperkecil.'); end if;
        select coalesce(max(urutan), 0) + 1 into v_urutan from kaskita.login_backgrounds;
        v_id := 'BG' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 18));
        insert into kaskita.login_backgrounds (id, urutan, gambar, created_by) values (v_id, v_urutan, v_gambar, v_user.id);
        perform kaskita.auditkan(v_user, 'TAMBAH_LATAR_LOGIN', v_id || ' (' || v_bytes || ' byte)');
      elsif p_action = 'deleteLoginBackgroundServer' then
        delete from kaskita.login_backgrounds where id = coalesce(v_args->>0, '');
        if not found then perform kaskita.gagal('Gambar latar tidak ditemukan.', 'P1006'); end if;
        perform kaskita.auditkan(v_user, 'HAPUS_LATAR_LOGIN', v_args->>0);
      elsif p_action = 'moveLoginBackgroundServer' then
        select * into v_ini from kaskita.login_backgrounds where id = coalesce(v_args->>0, '') for update;
        if not found then perform kaskita.gagal('Gambar latar tidak ditemukan.', 'P1006'); end if;
        if coalesce(v_args->>1, '') = '-1' then
          select * into v_tetangga from kaskita.login_backgrounds
            where (urutan, created_at) < (v_ini.urutan, v_ini.created_at) order by urutan desc, created_at desc limit 1 for update;
        else
          select * into v_tetangga from kaskita.login_backgrounds
            where (urutan, created_at) > (v_ini.urutan, v_ini.created_at) order by urutan, created_at limit 1 for update;
        end if;
        if found then
          update kaskita.login_backgrounds set urutan = v_tetangga.urutan where id = v_ini.id;
          update kaskita.login_backgrounds set urutan = v_ini.urutan where id = v_tetangga.id;
          if v_ini.urutan = v_tetangga.urutan then
            -- urutan kembar (data lama): pisahkan agar pertukaran terlihat
            update kaskita.login_backgrounds set urutan = urutan + case when id = v_ini.id then
              (case when v_args->>1 = '-1' then -1 else 1 end) else 0 end where id = v_ini.id;
          end if;
        end if;
      end if;
      return jsonb_build_object('success', true, 'id', v_id, 'loginBackgrounds',
        (select coalesce(jsonb_agg(id order by urutan, created_at), '[]'::jsonb) from kaskita.login_backgrounds));
    end;
  end if;

  perform kaskita.gagal('Aksi aplikasi tidak dikenal.');
exception
  when others then
    return jsonb_build_object(
      'success', false,
      'code', case sqlstate
        when 'P1001' then 'SESSION_EXPIRED'
        when 'P1003' then 'FORBIDDEN'
        when 'P1004' then 'VALIDATION'
        when 'P1005' then 'CONFLICT'
        when 'P1006' then 'NOT_FOUND'
        when '23505' then 'CONFLICT'
        when '28000' then 'SESSION_EXPIRED'
        else 'ERROR'
      end,
      'message', sqlerrm
    );
end
$$;

revoke all on function public.kaskita_api(text, text, jsonb) from public;
grant execute on function public.kaskita_api(text, text, jsonb) to anon, authenticated;
