# Connecting CAL ACE's Zoom account to the tracker

For the owner (or an admin) of the CAL ACE Zoom account. It takes about 10 minutes and costs nothing extra.
The account needs a paid plan (Pro, Business or Education) so meeting reports are available.

## 1. Create the app in Zoom

1. Go to **marketplace.zoom.us** and sign in with the CAL ACE Zoom account.
2. Top right: **Develop → Build App**.
3. Choose **Server-to-Server OAuth App** and name it `CAL ACE Tracker`.
4. On **App Credentials**, keep this page open: you'll need the **Account ID**, **Client ID** and **Client Secret**.
5. **Information**: fill in the company name (CAL ACE Nursing Academy) and a contact name and email.
6. **Scopes → Add Scopes**, and add these (search by name):
   - `meeting:write:meeting:admin` and `meeting:read:meeting:admin` (create and read meetings)
   - `meeting:write:registrant:admin` and `meeting:read:list_registrants:admin` (personal join links)
   - `meeting:delete:meeting:admin` (remove the non-class days from the recurring meetings)
   - `meeting:read:list_past_instances:admin` (find each class day's meeting)
   - `report:read:list_meeting_participants:admin` and `report:read:daily_usage:admin` (attendance reports)
   - `user:read:list_users:admin` (choose the host)
7. **Activation → Activate your app**.

## 2. Put the three keys in Supabase (never in chat or email)

1. Supabase → the CAL ACE project → **Edge Functions → Secrets**.
2. Add three secrets, copying each value from the Zoom App Credentials page:
   - `ZOOM_ACCOUNT_ID`
   - `ZOOM_CLIENT_ID`
   - `ZOOM_CLIENT_SECRET`
3. Save.

## 3. Turn it on in the tracker

1. Tracker → **Learning Management System → Attendance**, pick a CNA Hybrid start date, open **Sync Zoom**.
2. Press **Test connection**. It should say "Connected to Zoom. Meeting reports are available."
3. Enter the **Zoom user who hosts the classes** (a licensed user, not a basic one), tick
   **Use Zoom for CNA Hybrid theory attendance**, and press **Save**.
4. For each start date: **Create Zoom meetings**. Two recurring meetings are made (9 AM - 1 PM and 5 PM - 9 PM Pacific)
   on that start date's theory and make-up days, and every student gets a personal join link.
5. Students now see **Join Zoom** buttons in the Student Portal instead of Check in.

Zoom is synced every night after the evening session. Check **Review Exceptions** and **Verify Attendance** each day.
