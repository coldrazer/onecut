# One Cut: what data it keeps

One Cut stores game data in the Redis database Devvit gives each app, separately for each subreddit it's installed in. Nothing is sent anywhere else: no analytics service, no third-party servers.

## What's stored, per subreddit

| Data | Why | How long |
|---|---|---|
| Your Reddit user ID and username | To show your name on podiums and boards, and to keep one cut per person | Until you delete your data |
| Your cuts (the line, the pieces, the score, the time) | Results, rank, history and the crowd heatmap | 400 days |
| When you first opened each puzzle | Spotting cheating (a perfect cut a second after opening) and the moderators' "opened" count | 400 days |
| Streak, best streak, spare blades, badges, points | Your stats, flair and the boards | Until you delete your data |
| Settings: hidden name, flair badge, reminders | So they stick | Until you change them or delete your data |
| Shapes you draw and send | So moderators can review them | Until reviewed; approved shapes stay with the puzzle |
| Challenge links you create | So your friend sees your score | 30 days |
| Error reports from the game | So moderators can see what breaks; they hold the error text and where it happened, not who you are | Latest 200 |

The cross-subreddit league stores only subreddit names, player counts and each day's par. It holds nothing about individual players.

Account age and karma are checked when you cut, to decide whether you can reach the podium. Only the yes/no answer is kept, and it is checked again after 24 hours.

## Your controls (Me tab → Settings)

- **Hide my name on podiums and boards.** You still play and score; others see "Someone".
- **Reminders** are off unless you turn them on.
- **Delete my One Cut data** removes your cuts and their marks on the heatmap, your streak, badges, points, settings, challenges and pending shapes, and removes the One Cut flair the app gave you. It can't be undone.

## What moderators see

Per-day totals, a list of flagged cuts (username, puzzle, reason), shapes sent for review (with usernames), and error reports. Moderators can't see anyone's settings and can't read other players' data beyond what the game shows everyone.

## What's posted on Reddit

- A post for each day's puzzle, by the app.
- A results comment after each day, by the app, naming the day's champion unless they hid their name.
- A weekly recap and a monthly season post, if the subreddit has them on. Hidden players appear as "someone".
- Your result as a comment from your account, **only when you tap Share** and Reddit lets the app post for you.
- Flair for streaks, badges and trophies, if the subreddit has flair on.
