// The Terms & Conditions and the Privacy Policy shown in the app (Settings, and the sign-in screen's link), as HTML for
// app/(settings)/otherinfo.jsx. Written from what this app and its servers actually do; keep them in step when that changes.
// Company details as in the Cradlewell app (src/config.js there: COMPANY, SUPPORT).
const POLICY_UPDATED = '18 December 2026';

const style = `<style>
h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 18px; margin: 28px 0 8px; } h3 { font-size: 16px; margin: 18px 0 6px; }
p, li { margin: 0 0 10px; } ul { padding-left: 20px; margin: 0 0 10px; } .muted { color: #526070; font-size: 14px; }
</style>`;
const CO = 'Cradlewell';
const ADDRESS = 'Site No. 26, Laskar Hosur, Adugodi, Koramangala, Bengaluru, Karnataka 560030, India';
const EMAIL = '<a href="mailto:care@cradlewell.com">care@cradlewell.com</a>', PHONE = '<a href="tel:+919363893639">+91 93638 93639</a>';
const CONTACT = `${EMAIL} or ${PHONE} (Monday to Saturday, 9:00 AM to 7:00 PM)`;

export const PRIVACY_POLICY = `${style}
<h1>Privacy Policy</h1>
<p class="muted">Cradlewell Nurse app · Last updated ${POLICY_UPDATED}</p>

<p>This policy explains what information the Cradlewell Nurse app collects about you, why, who can see it, how long it
is kept, and your rights. It applies to nurses who use the app to work with Cradlewell. The app is run by ${CO}
("we"), registered at ${ADDRESS}.</p>

<h2>1. What we collect</h2>
<h3>Your account and profile</h3>
<ul>
<li>Your mobile number and email, used to sign you in with a one-time code (OTP).</li>
<li>Your profile: name, photo, qualification, specialization, years of experience and address.</li>
<li>Documents you upload, such as certificates and identity proof.</li>
</ul>
<h3>Your work</h3>
<ul>
<li>Your visits: the family, the home address, the date and time of each shift.</li>
<li>Check-in and check-out: the time you entered the family's PIN. We also count wrong PIN tries, to stop guessing.</li>
<li>Attendance: the days you marked present, and days recorded as absent.</li>
<li>Leave: the dates, the type of leave and the reason you write.</li>
<li>Travel allowance: the photos of your bills and tickets, the text and amount read from them, the requests you send
(with their photo and amount), and what was approved and paid.</li>
</ul>
<h3>Your location</h3>
<p>Only around your visits, as explained in section 3. The app does not follow you at other times.</p>
<h3>Messages</h3>
<p>Your chat messages with the families you visit, and the files you send in them.</p>
<h3>Your phone</h3>
<ul>
<li>A notification token, so we can send notifications to your phone.</li>
<li>Our servers record each request (the time, the address asked for and the network address) to keep the service
working and safe.</li>
</ul>

<h2>2. Why we use it</h2>
<ul>
<li>To check who you are and that Cradlewell has approved you.</li>
<li>To give you your visits, and to record when each visit started and ended.</li>
<li>To record attendance and leave, and plan a backup nurse when you are away.</li>
<li>To check and pay your travel allowance, and to stop the same bill from being paid twice.</li>
<li>To let the family see you are on the way, and to talk with them about the visit.</li>
<li>To send you reminders and answers: visits, attendance, leave and travel.</li>
<li>To keep the app safe, and to look into problems, complaints and disputes.</li>
</ul>
<p>We do not sell your information, and we do not use it for advertising.</p>

<h2>3. Your location</h2>
<ul>
<li><b>When it is shared:</b> from 1 hour before a visit starts, until you check in or reach the family's home (within
100 metres). If you never do either, it stops 2 hours after the shift ends. At all other times, positions your phone
sends are dropped and not saved.</li>
<li><b>Starting point:</b> before a visit, the place you start from is saved once.</li>
<li><b>Who sees it:</b> the family of that visit sees you on a map while you are on the way, and sees when you have
arrived. The Cradlewell team can see it too.</li>
<li><b>In the background:</b> if you allow location "all the time", sharing also works while the phone is locked or
another app is open. Your phone shows a notification while it is on.</li>
<li><b>The route map:</b> to draw your route to the family's home, your position and the home address are sent to Google.
Your phone keeps the route for up to 30 days, so it is not asked for again.</li>
<li><b>Turning it off:</b> you can switch location off in your phone settings at any time. The family will then not see
you on the way.</li>
</ul>

<h2>4. Who can see your information</h2>
<ul>
<li><b>The Cradlewell team</b> sees your profile, documents, visits, attendance, leave, travel bills and requests, and
your location during visits, to run the service.</li>
<li><b>The families you visit</b> see your name, your photo, your location while you are on the way (section 3), and
your messages to them.</li>
<li><b>Companies that help us run the app,</b> only for that work:
<ul>
<li>Google, for maps and routes.</li>
<li>Expo, Google (Firebase) and Apple, to deliver notifications.</li>
<li>Our hosting provider, which runs our servers and stores our database.</li>
</ul>
Bill photos are read on our own server, not by an outside service.</li>
<li><b>The law:</b> when the law requires it, or to protect someone's safety.</li>
</ul>

<h2>5. How long we keep it</h2>
<ul>
<li>Chat messages and their files: deleted 2 days after they are sent, for the family too.</li>
<li>Notifications in the app: 30 days.</li>
<li>Bill photos, and photos sent with travel requests: deleted 90 days after the bill or request is paid or rejected.
The amounts stay in the payment records.</li>
<li>Files of a profile change: deleted once the change is rejected, or saved to your profile.</li>
<li>Wrong PIN counts: 30 days.</li>
<li>Your profile, visits, attendance, leave, location records and payment records: kept while you work with Cradlewell,
and afterwards only for as long as the law, an open payment or a dispute needs.</li>
</ul>

<h2>6. How we protect it</h2>
<p>The app talks to our servers over an encrypted connection. Only signed-in, approved nurses can use the app, and only
the Cradlewell team can open the admin pages. Each nurse can see only her own records and files. No system is perfectly
safe, so please keep your phone locked and never share your OTP.</p>

<h2>7. Your rights</h2>
<p>Under India's Digital Personal Data Protection Act, 2023, you can:</p>
<ul>
<li>ask what information we hold about you, and who we shared it with;</li>
<li>correct it (you can change most of your profile in the app; changes are checked by Cradlewell first);</li>
<li>delete your account and your data: in the app (Profile, Delete my account), or at
https://nurse.cradlewell.com/delete-account with your mobile number. If you have visits coming up, the care team hands
them to another nurse first, and your account is deleted within 7 days. We keep only what the law or an open payment or
dispute needs;</li>
<li>withdraw your consent, for example by switching location off or closing your account. Some parts of the app will
then stop working, and you may not be able to take visits;</li>
<li>nominate someone to act for you if you cannot;</li>
<li>complain to our Grievance Officer (below), and then to the Data Protection Board of India.</li>
</ul>

<h2>8. Children</h2>
<p>The app is only for nurses aged 18 or over. Families' newborns are cared for in the visits, but the app does not ask
for information about them beyond what a visit needs.</p>

<h2>9. Changes to this policy</h2>
<p>If we change this policy, we will update the date above. If the change is important, we will tell you in the app.</p>

<h2>10. Contact and Grievance Officer</h2>
<p>For questions, requests about your information or complaints, contact our Grievance Officer at ${CONTACT},
or write to ${CO}, ${ADDRESS}. We will answer within 30 days.</p>
`;

export const TERMS = `${style}
<h1>Terms &amp; Conditions</h1>
<p class="muted">Cradlewell Nurse app · Last updated ${POLICY_UPDATED}</p>

<p>These terms are an agreement between you and ${CO} ("we") about the Cradlewell Nurse app. By signing in
and using the app, you accept them. They sit alongside your work agreement with Cradlewell. Where the two differ, your
work agreement wins.</p>

<h2>1. Who can use the app</h2>
<ul>
<li>The app is for qualified nurses aged 18 or over who work with Cradlewell.</li>
<li>After you create your profile, Cradlewell checks it. You can use the app only once Cradlewell approves you.</li>
<li>Cradlewell can stop your access if you stop working with us or break these terms.</li>
</ul>

<h2>2. Your account</h2>
<ul>
<li>You sign in with your mobile number and a one-time code. Never share the code or let anyone else use your account.</li>
<li>The information in your profile and documents must be true and your own. Profile changes are checked by Cradlewell
before they apply.</li>
<li>Tell Cradlewell straight away if your phone is lost or someone else may be using your account.</li>
</ul>

<h2>3. Visits, check-in and check-out</h2>
<ul>
<li>Each visit starts and ends only when you enter the PIN the family gives you at the visit. Check-in and check-out
open 60 minutes before the shift starts and ends.</li>
<li>Ask the family for the PIN in person. Entering a PIN you were not given at the visit, or guessing it, is misconduct.
After 5 wrong PINs you must wait 10 minutes; after 10, only Cradlewell can unlock the visit.</li>
<li>If a visit is missing a PIN, your next check-in is locked until you enter it.</li>
</ul>

<h2>4. Attendance and leave</h2>
<ul>
<li>Mark your attendance in the app each working day, between 7:00 AM and 9:00 AM (India time). A working day you do
not mark is recorded as absent. Contact Cradlewell admin if this is wrong.</li>
<li>Apply for leave in the app, up to 30 days at a time. Leave counts only once Cradlewell approves it.</li>
<li>If you have checked in today, your leave can start from tomorrow at the earliest.</li>
</ul>

<h2>5. Location during visits</h2>
<p>While you travel to a visit, the app shares your location with the family and Cradlewell, as explained in the
Privacy Policy. Please allow location for the app. If you turn it off, the family cannot see you are on the way.</p>

<h2>6. Travel allowance</h2>
<ul>
<li>Upload a photo of each bill or ticket in the app, for today or the 6 days before, up to 10 a day. Then submit the day.</li>
<li>A bill is added only if its date and amount can be read and the date is the day you chose. Payment screenshots are
accepted only for BMTC buses and Metro.</li>
<li>Each bill can be paid only once. Uploading the same bill again, someone else's bill, or a changed bill is misconduct.</li>
<li>For a problem with a bill, send a request in the app with the amount and, where there is a bill, its photo.</li>
<li>Cradlewell checks bills and requests, decides the amount, and pays approved amounts for each week (Monday to Sunday).</li>
</ul>

<h2>7. Families and their information</h2>
<ul>
<li>Use the chat only for the visits: be polite and professional.</li>
<li>Keep everything you learn about a family, their home and their baby confidential. Do not copy it, share it or post it
anywhere, during or after your work with Cradlewell.</li>
<li>Chat messages are deleted 2 days after they are sent. For anything that must be kept, tell Cradlewell.</li>
</ul>

<h2>8. Using the app properly</h2>
<p>Do not try to get around the app's checks, reach other nurses' or families' information, overload or break the app,
or use it for anything other than your work with Cradlewell.</p>

<h2>9. If something goes wrong</h2>
<ul>
<li>We work to keep the app running, but it may sometimes be slow or unavailable, for example when there is no network.
If you cannot use it, contact Cradlewell admin. Your work records can be corrected.</li>
<li>Maps, routes and travel times are estimates.</li>
<li>As far as the law allows, Cradlewell is not responsible for losses caused by the app being unavailable or by
mistakes in estimates. This does not limit anything the law does not let us limit.</li>
</ul>

<h2>10. Ending your use</h2>
<p>You can stop using the app at any time by contacting Cradlewell. We can suspend or end your access if you break these
terms, or when you stop working with Cradlewell. Records we must keep are kept as the Privacy Policy explains.</p>

<h2>11. Changes to these terms</h2>
<p>If we change these terms, we will update the date above and tell you in the app. If you keep using the app after a
change, you accept the new terms.</p>

<h2>12. Law and disputes</h2>
<p>These terms are governed by the laws of India. Disputes go to the courts of Bengaluru, Karnataka.</p>

<h2>13. Contact</h2>
<p>Questions about these terms: ${CONTACT}.</p>
`;
