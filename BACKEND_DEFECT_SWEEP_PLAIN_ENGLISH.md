# What We Fixed, In Plain English

*No code, no jargon. Written for whoever needs to understand what happened on
11 December 2026 without reading the technical version.*

---

## The one-paragraph version

Our booking website had five problems that were hiding behind each other. None of
them was a disaster on its own, and none of them looked wrong on the screen. Four of
them were the kind of mistake that only shows up later — when the clock changes, when
the calendar rolls over, or when the number of customers grows. We found them, fixed
them, measured the result, and put the website back online the same day. We did not
rebuild it from scratch, and that was the most important decision of the day.

---

## First, what a "backend" actually is

Think of the website as a restaurant.

The **front of house** is what customers see: the menu, the photos, the booking form.
That part looked fine. This story is not about that part.

The **backend** is the kitchen. Nobody sees it. It takes the order, checks whether the
ingredients are in stock, writes the order in the book, tells the staff what to cook
and when, and takes the payment. If the kitchen is slow or writes down the wrong time,
the customer experiences it as "the website is broken", even though the menu looked
perfect.

Everything below happened in the kitchen.

---

## Problem 1: We did not agree on what time it was

**What customers saw:** bookings landing on the wrong day, reminders going out at odd
hours, and staff arriving when nobody expected them.

**What was actually happening:** the website runs on servers that keep time in London.
Our customers and staff live in Singapore. Singapore is eight hours ahead. Whenever
the kitchen wrote down a time, it sometimes wrote London time and sometimes Singapore
time — and eight hours is enough to move a booking from Friday evening to Friday
morning, or from one day into the next.

**The everyday version:** imagine a hotel where the front desk writes "7 pm" on the
guest's card, but the card is read by a kitchen that thinks in a different time zone.
The guest shows up at seven. The kitchen expected them at three in the morning.

**The fix:** we now write times down in exactly one way, in one place, and everything
that needs a time goes through that one place. There is no longer a second opinion to
get wrong. And we removed nine places in the older copy of the code where the same
mistake had been made.

**Why it was hard to spot:** the code looked reasonable. It read a date, adjusted it,
and saved it. It was wrong in a way that only appears in the eight hours when the two
time zones disagree about which day it is.

---

## Problem 2: We asked the kitchen to re-count the calendar, one item at a time

**What customers saw:** pages that felt heavy, and a booking screen that got slower the
more visits a customer had booked.

**What was actually happening:** for every single visit in a booking, the website asked
the database to work out the next available day. A customer with twenty visits made
the database answer that question twenty times, in a queue, one after another.

**The everyday version:** it is like a shop assistant who, for each item at the till,
walks to the back room to check the stock list — instead of checking the list once and
serving everything from it.

**The fix:** the calendar arithmetic now happens once, in our own code, and the answer
is used for the whole booking. The database is asked the questions it is good at and
nothing else.

---

## Problem 3: We had a phone book nobody could use

**What customers saw:** nothing, yet. This is the one that was waiting for us.

**What was actually happening:** when a customer books, the system has to find
available staff in their city. To be forgiving about spelling — "Singapore " with a
stray space, or "singapore" in lowercase — the code asked the database to compare city
names *after* converting them to lowercase. That sounds harmless. The trouble is that
the database keeps its alphabetical index of cities in the normal spelling, so the
moment you say "compare them after converting", it cannot use the index at all. It has
to read every single row, one by one, every time. With 35 staff that is invisible. With
35,000 it is a website that stops responding.

**The everyday version:** you have a phone book sorted by surname, and you ask someone
to find everyone whose surname is "smith" *when written backwards*. The book is useless
for that question, so they read the whole thing, cover to cover, every time.

**The fix:** we had the database print a second, permanent index — the surnames as
written backwards — and keep it up to date automatically. Now the question is fast and
the book is still forgiving about spelling. Nothing in the rest of the system has to
remember to maintain it.

**How much faster:** on a test table of fifty thousand rows, the old way took about
22 milliseconds and read all fifty thousand. The new way takes about 0.014
milliseconds and reads one. That is roughly fifteen hundred times faster — and more
importantly, the new way does not get slower as the business grows.

**The one risk:** the new code needs the new index to exist. If we had shipped the code
first, the site would have broken. So we added the index first, checked it, and only
then shipped the code. That ordering is written down in the technical version.

---

## Problem 4: Sixty trips to the storeroom for one order

**What customers saw:** a dashboard that took a few seconds to open.

**What was actually happening:** to display twenty jobs, the page asked the database for
the same three reference lists sixty times — three times per job. Those lists change
about once a month.

**The everyday version:** a chef who walks to the storeroom to check the price of flour
before pricing each individual dish, sixty times in one evening.

**The fix:** the answer is now kept on a notepad for thirty seconds. The first request
still goes to the storeroom; the next sixty read the notepad. After thirty seconds the
notepad is thrown away and the next request fetches fresh data. Cheap, simple, and it
cannot serve month-old data.

---

## Problem 5: The smoke alarm was never wired up — and one of them cried wolf

**What customers saw:** nothing. This one is entirely about how confidently we could
say "it works".

**What was actually happening:** two separate things.

First, the automated checks that are supposed to catch mistakes before they reach
customers could not even run. They needed a database, and the instructions for setting
one up were wrong, so for a while nobody ran them. A check that cannot run is not a
check.

Second, one check that *did* run was testing the wrong thing. It asserted a specific
discount percentage that had been deliberately changed months earlier. It had been
failing — or being ignored — for so long that people had stopped reading the result. An
alarm that cries wolf is worse than no alarm, because it teaches everyone to ignore the
panel.

**The fix:** the checks now build their own throwaway database, so they can run
anywhere without touching real data. The wrong expectation was corrected to match how
the business actually prices things today. There are now 28 of these checks passing,
where before there were effectively none.

---

## Why we did not knock the building down

The loudest suggestion in any bad week is "let's rewrite it properly". We did not, and
here is the reasoning in one place.

Four of the five problems were not design flaws. They were **facts about the world that
the code had not written down**: Singapore is eight hours ahead of the server; a phone
book cannot answer a question it was not sorted for; a list that changes monthly should
not be fetched once per row; an index cannot be used if you wrap the column in a
function.

A rewrite would have started from an empty file — and would have had to rediscover
exactly the same four facts, with no checks to warn it when it got one wrong. We would
have paid twice for the same lessons and shipped the same bugs on a new schedule.

What we did instead: kept the building, fixed the plumbing, and wrote the lessons down
in a form the computer enforces — one way to handle time, an index nobody has to
maintain, a notepad with a 30-second lifetime, and checks that fail loudly when the
rules change.

---

## What actually got faster

These are measured, not estimated. Two of them you can feel on a phone; the rest are
about how the site behaves when it is busy.

| What | Before | After | In everyday terms |
|---|---|---|---|
| Website first load | 1.3 MB | 0.28 MB | a four-photo email instead of a twenty-photo one |
| The same, compressed on the wire | 308 KB | 86 KB | about a quarter of the data over mobile data |
| Data the site downloads to show the service list | 90 KB | 5 KB | eighteen times less |
| Searching for available staff in a city | reads the whole list, every time | goes straight to the answer | 22 milliseconds → 0.014 milliseconds on a test of 50,000 rows |
| A customer's job photos | whatever the phone sent | a fifth of that | 80–90% less storage per photo |
| Automatic checks that prove it works | none that ran | 28 passing | a real smoke alarm |

Where those numbers come from, plainly: the sizes are the actual files and the actual
data the live site sends — nothing was estimated on a spreadsheet. The staff-search
figure comes from a test table of fifty thousand rows, because the real site has only
35 staff and at that size both methods are instant. That is the honest limit of the
claim: it is not "the site is fifteen hundred times faster". It is "the search no
longer gets slower as the business grows", and that is the part that matters.

The last row is the one I would keep if I could only keep one. Everything above it
could quietly go backwards next month and nobody would notice. The checks notice.

---

## The older copy, side by side

There are two copies of this project on the machine, and they are not the same age. One
is the working copy that goes to the live site. The other is an older copy, three
months behind, with its own separate history and its own separate address for pushing
changes. Here is what that difference actually means, in things you can point at:

| | Older copy | Working copy |
|---|---|---|
| Age | about three months old, and 53 changes behind | current, deployed |
| First load of the website | 1.3 MB in one lump, downloaded before anything appears | 0.28 MB, in pieces, downloaded only as needed |
| Data sent for the service list | 90 KB, every visit | 5 KB, compressed |
| Finding staff in a city | reads the whole staff list on every booking | uses a permanent index, answers instantly |
| Photos taken by staff | stored exactly as the phone sent them | shrunk to about a fifth, automatically |
| Partner/company portal | does not exist | exists |
| Automated checks | two helper scripts, no pass or fail | 28 checks, all passing |
| Safety net when changing something | none — change and hope | change, run the checks, know |

The older copy is not a bad version of the working one. It is an **earlier** one: fewer
features, the same five bugs, and no way to prove a change is safe. Nothing from it
should be built, deployed or pushed — the moment someone edits it by accident, it stops
being a reliable record of what September looked like.

**Why that matters in money terms:** if the old copy were still the live site, every
visitor would download five times more data than necessary, and every booking would do
the expensive search. On a quiet site with 35 staff that is invisible. On a busy one it
is the difference between a page that opens and a page that times out — and it would
arrive without warning, on the busiest day of the year.

---

## Why this is good

Not "good" in the sense of tidy. Good in the sense of cheaper, safer, and able to grow.

- **Cheaper to run, and cheaper for the customer.** Mobile data is a real cost to
  someone on a prepaid plan. A quarter of the bytes for the same page is a quarter of
  the wait and a quarter of the data bill, on every visit.
- **It stays fast when the business grows.** The old search got slower with every new
  member of staff. The new one does not. That means no panic rebuild on the day the
  business is finally busy.
- **Fewer wrong-day bookings.** One way to write a time means the eight-hour gap between
  the server and Singapore can no longer move a booking. That is a customer-service
  problem removed at the source, not an apology template added.
- **Photos stop being the hidden bill.** Job photos were the fastest-growing thing we
  stored. Shrinking them on the way in removes 80–90% of that growth, and nobody has to
  remember to do it.
- **Changes become provable.** 28 checks that fail loudly when a rule changes is the
  difference between "I think it works" and "I can show you it works". It is also what
  makes the next change cheap instead of frightening.
- **We did not pay for a rewrite.** A rewrite would have cost months, lost features, and
  rediscovered the same five facts the hard way. We kept the building and fixed the
  plumbing, which is why this went live in a day instead of a quarter.

---

## One loose end, stated honestly

We made one improvement that lets browsers keep a copy of the service list for thirty
seconds instead of asking again. The website now says "you may keep this briefly" — but
something in front of the website on the way to the public internet is still saying
"do not keep anything". So the improvement is only half switched on: the site itself is
doing less work, but a returning visitor still downloads the list again.

It is a one-line change wherever that outer layer is configured, and it is written down
in the technical version so it does not get lost.

---

## If you are the person signing off

1. **What changed, in one line.** Five faults in the part of the website nobody sees
   were found and fixed, and the site went back online the same day.
2. **What it cost.** One working day, one engineer, no new services, no rewrite.
3. **What customers will notice.** Pages that arrive faster on mobile data, and bookings
   that stay on the day they were made for. Nothing to relearn, no new screens.
4. **What is still open.** One setting in the outer layer of the hosting still tells
   browsers not to keep the service list. Half of one speed improvement is therefore
   idle. It is a small, known, written-down job — not a surprise.
5. **What to ask for next time.** Before any change goes live: do the checks pass, and
   what did we measure? If nobody can answer those two questions, the change is not
   ready, however good it looks.

---

## If you only remember five words

**Backend** — the kitchen. Nobody sees it, everybody feels it.

**Index** — the phone book. Sorted properly, answers are instant; asked the wrong way,
it is a paperweight.

**Cache** — a notepad that keeps an answer for a short while so you do not redo the
work.

**Timezone** — the eight hours between the server and Singapore. It is always there,
even when nobody mentions it.

**Test** — a smoke alarm. Only worth having if it is wired up, and only useful if it
does not cry wolf.

---

*The technical version of all of this — with the queries, the timings, the deploy steps
and the code — is in `BACKEND_DEFECT_SWEEP.md`. This file is the version to hand to
someone who does not read code.*
