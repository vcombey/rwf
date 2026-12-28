-- Local demonstration accounts. Only Camille can sign in.
INSERT INTO users (id, username, email, bio, password_hash) VALUES
  ('10000000-0000-4000-8000-000000000001', 'camille', 'camille@example.test', 'I print maps and collect field notes.', 'scrypt$32768$8$1$journal-demo-only$774cb8acce31941f178dcf1a89fed4aa6cdb74e658f6db21b2f8922483a0ecfc19108d5ba456f028cff58e8ac77a434b477bcd29bf9428711a4924596904b2e0'),
  ('10000000-0000-4000-8000-000000000002', 'theo', 'theo@example.test', 'Baker on the morning shift.', '!'),
  ('10000000-0000-4000-8000-000000000003', 'mina', 'mina@example.test', 'Sound recordist. Mostly trains and birds.', '!'),
  ('10000000-0000-4000-8000-000000000004', 'sam', 'sam@example.test', 'I make small tools for the web.', '!'),
  ('10000000-0000-4000-8000-000000000005', 'ines', 'ines@example.test', 'Gardener on a third-floor balcony.', '!');

INSERT INTO articles (id, author_id, slug, title, description, body, tags, created_at, updated_at) VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'the-shortest-map', 'The shortest map', 'A walk from the station to the studio.', 'I gave a friend a map with **three landmarks** and no street names. She reached the studio in eleven minutes. The red door was easier to spot than the address.', '{maps,design}', '2026-05-01 10:00:00+00', '2026-05-01 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 'an-extra-loaf', 'An extra loaf', 'What I learned from baking in pairs.', 'Split a batch in two. Bake one loaf now and give the other another hour. Label the parchment **before** the loaves go in.', '{bread,food}', '2026-05-02 10:00:00+00', '2026-05-02 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003', 'room-tone-at-dawn', 'Room tone at dawn', 'Thirty quiet seconds in the kitchen.', 'The fridge compressor runs in cycles. I recorded two versions of *silence* so I could edit across the moment it switched off.', '{sound,fieldwork}', '2026-05-03 10:00:00+00', '2026-05-03 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000004', 'a-smaller-test-case', 'A smaller test case', 'A bug that only needed two rows.', 'I deleted every row except the two with matching timestamps. The order changed after a rebuild. Adding a second key to `ORDER BY` made the test repeatable.', '{code,testing}', '2026-05-04 10:00:00+00', '2026-05-04 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000005', 'mint-in-a-bucket', 'Mint in a bucket', 'A small boundary for an ambitious plant.', 'I moved the mint into its own pot last April. By June the roots had reached the drainage holes. **Check underneath** before setting it on soil.', '{garden,food}', '2026-05-05 10:00:00+00', '2026-05-05 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000001', 'paper-in-the-rain', 'Paper in the rain', 'A pencil survives the weather.', 'I tried ink, graphite and a wax crayon on damp paper. The pencil won for detail. The crayon won for marking the **way home**.', '{maps,fieldwork}', '2026-05-06 10:00:00+00', '2026-05-06 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000002', 'the-last-heel', 'The last heel', 'A jar of toasted crumbs.', 'Cut the heel into small cubes and toast them until crisp. Crush half for the soup and keep the rest for a *very crunchy* salad.', '{bread,food}', '2026-05-07 10:00:00+00', '2026-05-07 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000003', 'a-train-in-stereo', 'A train in stereo', 'Where to listen on a platform.', 'At the far end I could hear the train enter on the left and leave on the right. In the middle, the **roof** filled both channels with echoes.', '{sound,travel}', '2026-05-08 10:00:00+00', '2026-05-08 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000004', 'urls-worth-keeping', 'URLs worth keeping', 'A title can change after publication.', 'I saved the original link and edited the title three times. A stable `slug` kept the bookmark useful and left the author free to rewrite.', '{code,design}', '2026-05-09 10:00:00+00', '2026-05-09 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000010', '10000000-0000-4000-8000-000000000005', 'a-calendar-for-beans', 'A calendar for beans', 'Counting warm nights instead of days.', 'The first sowing sat still for two weeks. The second caught up in five days. My new calendar has a column for the **overnight low**.', '{garden,fieldwork}', '2026-05-10 10:00:00+00', '2026-05-10 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000001', 'a-river-in-two-colours', 'A river in two colours', 'Printing a floodplain with two plates.', 'I printed the river in blue and the streets in ochre. Their overlap made a third colour, exactly where the old *ferry crossing* used to be.', '{maps,design}', '2026-05-11 10:00:00+00', '2026-05-11 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000012', '10000000-0000-4000-8000-000000000002', 'bench-notes', 'Bench notes', 'One useful measurement per batch.', 'I write down the dough temperature just after mixing. It explains more about the next **four hours** than the time on the clock.', '{bread,fieldwork}', '2026-05-12 10:00:00+00', '2026-05-12 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000013', '10000000-0000-4000-8000-000000000003', 'borrowed-birdsong', 'Borrowed birdsong', 'An unexpected duet over the courtyard.', 'A blackbird repeated a whistle from the bakery door. I kept the door in the recording. Without it, the **reply** sounded like a coincidence.', '{sound,garden}', '2026-05-13 10:00:00+00', '2026-05-13 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000014', '10000000-0000-4000-8000-000000000004', 'an-empty-feed', 'An empty feed', 'Why the first screen deserves a test.', 'With a dozen posts the page looked complete. With zero, the link to the editor disappeared. I now test both `0` and `11` rows.', '{code,testing}', '2026-05-14 10:00:00+00', '2026-05-14 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000015', '10000000-0000-4000-8000-000000000005', 'seeds-by-post', 'Seeds by post', 'Three envelopes from three friends.', 'Each envelope carried a place and a year. I copied both onto the plant labels. When the first flowers opened, I sent each friend a **photo**.', '{garden,travel}', '2026-05-15 10:00:00+00', '2026-05-15 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000016', '10000000-0000-4000-8000-000000000001', 'one-bridge-at-a-time', 'One bridge at a time', 'Following a canal without a phone.', 'Fold the map at the next bridge. The crease marks the destination and the smaller page leaves one hand free for a *coffee*.', '{maps,travel}', '2026-05-16 10:00:00+00', '2026-05-16 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000017', '10000000-0000-4000-8000-000000000002', 'saturday-buns', 'Saturday buns', 'The tray that always browns first.', 'A sheet of white bread showed me the hot corner of the oven. Now I rotate the tray when the first bun turns **gold**.', '{bread,food}', '2026-05-17 10:00:00+00', '2026-05-17 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000018', '10000000-0000-4000-8000-000000000003', 'a-minute-of-rain', 'A minute of rain', 'Listening to the surface below the drops.', 'The same shower sounded like applause on the awning and a soft hiss on gravel. I kept **both tracks** and faded between them.', '{sound,fieldwork}', '2026-05-18 10:00:00+00', '2026-05-18 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000019', '10000000-0000-4000-8000-000000000004', 'readable-fixtures', 'Readable fixtures', 'How to describe a tiny publishing site.', 'Give each writer a name and each article a stable address. Then a test can ask for `/article/readable-fixtures` and tell a reader exactly what it expects.', '{code,testing}', '2026-05-19 10:00:00+00', '2026-05-19 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000020', '10000000-0000-4000-8000-000000000005', 'the-evening-balcony', 'The evening balcony', 'Mapping the last patch of sunlight.', 'At six I marked the shadow of the rail with chalk. By seven only one corner was bright. That is where the **tomatoes** live now.', '{garden,design}', '2026-05-20 10:00:00+00', '2026-05-20 10:00:00+00');

INSERT INTO follows (follower, followed) VALUES
  ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002'),
  ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003'),
  ('10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000004'),
  ('10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000005'),
  ('10000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000002');

INSERT INTO article_favorites (user_id, article_id) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000020'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000019'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000020'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000016'),
  ('10000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000020'),
  ('10000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000019'),
  ('10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000018'),
  ('10000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000018'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000014'),
  ('10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000012'),
  ('10000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000011'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000005'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000004'),
  ('10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000002'),
  ('10000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001');

INSERT INTO article_comments (article_id, author_id, body, created_at) VALUES
  ('20000000-0000-4000-8000-000000000020', '10000000-0000-4000-8000-000000000001', 'I want to draw this as a series of transparent maps.', '2026-05-21 10:00:00+00'),
  ('20000000-0000-4000-8000-000000000020', '10000000-0000-4000-8000-000000000005', 'Come over at six and bring your pencils!', '2026-05-21 11:00:00+00'),
  ('20000000-0000-4000-8000-000000000019', '10000000-0000-4000-8000-000000000003', 'I used the same idea to name my sound clips.', '2026-05-21 12:00:00+00'),
  ('20000000-0000-4000-8000-000000000018', '10000000-0000-4000-8000-000000000004', 'The awning is my favourite part.', '2026-05-21 13:00:00+00'),
  ('20000000-0000-4000-8000-000000000017', '10000000-0000-4000-8000-000000000005', 'That explains my last tray of biscuits.', '2026-05-21 14:00:00+00'),
  ('20000000-0000-4000-8000-000000000016', '10000000-0000-4000-8000-000000000002', 'I can recommend a bakery at the third bridge.', '2026-05-21 15:00:00+00'),
  ('20000000-0000-4000-8000-000000000014', '10000000-0000-4000-8000-000000000001', 'Eleven is perfect for testing a second page.', '2026-05-21 16:00:00+00'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', 'The red door is still there.', '2026-05-21 17:00:00+00');
