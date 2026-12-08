-- Time zone names: browsers (ICU) still report some zones by legacy names, e.g.
-- "Asia/Calcutta". Postgres builds that use the system tzdata may not know them
-- (Ubuntu moved the legacy links to the optional tzdata-legacy package), and the
-- old fallback, current_setting('TimeZone'), is the *session* zone, which the
-- app's driver (sqlx) sets to UTC. The result was every analysis running in UTC.
-- Map the legacy names ICU still treats as canonical to their current names.
create or replace function analytics.resolve_tz(p_tz text)
returns text language plpgsql stable as $$
declare
    alias constant jsonb := '{
        "Asia/Calcutta": "Asia/Kolkata",
        "Asia/Katmandu": "Asia/Kathmandu",
        "Asia/Saigon": "Asia/Ho_Chi_Minh",
        "Asia/Rangoon": "Asia/Yangon",
        "Asia/Dacca": "Asia/Dhaka",
        "Asia/Thimbu": "Asia/Thimphu",
        "Asia/Ulan_Bator": "Asia/Ulaanbaatar",
        "Asia/Macao": "Asia/Macau",
        "Asia/Ujung_Pandang": "Asia/Makassar",
        "Europe/Kiev": "Europe/Kyiv",
        "Atlantic/Faeroe": "Atlantic/Faroe",
        "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
        "America/Catamarca": "America/Argentina/Catamarca",
        "America/Cordoba": "America/Argentina/Cordoba",
        "America/Jujuy": "America/Argentina/Jujuy",
        "America/Mendoza": "America/Argentina/Mendoza",
        "America/Indianapolis": "America/Indiana/Indianapolis",
        "America/Louisville": "America/Kentucky/Louisville",
        "America/Godthab": "America/Nuuk",
        "America/Coral_Harbour": "America/Atikokan",
        "Pacific/Truk": "Pacific/Chuuk",
        "Pacific/Ponape": "Pacific/Pohnpei",
        "Pacific/Enderbury": "Pacific/Kanton"
    }';
    t text;
begin
    foreach t in array array[p_tz, alias ->> p_tz] loop
        continue when t is null;
        begin
            perform now() at time zone t;
            return t;
        exception when invalid_parameter_value then
            null;
        end;
    end loop;
    return current_setting('TimeZone');
end
$$;
