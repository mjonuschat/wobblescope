# How Wobblescope differs from Shake&Tune

Wobblescope builds on Shake&Tune, and its numbers are checked against Shake&Tune's own code on
the same recordings. For most results the two agree. This page lists the few places where
Wobblescope deliberately does something different, and why.

If you compare a result with Shake&Tune and the numbers differ, look here first.

## The basics

### Should I expect the same numbers as Shake&Tune?

For input shaper results, yes. The recommended shapers and frequencies come from the same
method. The differences below are small. Each one covers a case Shake&Tune did not
handle, or adds a check.

### Which version of Shake&Tune do you compare against?

The version from 16 January 2026,
[commit `354ee4b`](https://github.com/Frix-x/klippain-shaketune/commit/354ee4be6db218715239f7b9411c2c37fdea23dd).
Later changes in Shake&Tune are not reflected here.

### Why change anything?

Shake&Tune leaves a few situations open. In some it stops with
an error, or places a peak slightly off. In others the result can reassure more than it
should, such as a belt test that says "Excellent" for a printer with a weak motor. And some
things it was not built for, such as testing a chip mounted on the bed.


## Belt comparison

### Why does my belt health score drop when one belt is much stronger than the other?

Shake&Tune's similarity score checks whether the two belt curves have the same shape. It does
not look at how tall they are. A belt with twice the vibration of the other can still score 99%,
even though that usually points to a worn belt, a loose belt or a weak motor.

Wobblescope also compares how strong the two belts are. It looks for a stretch of at least
30 Hz where the same belt is clearly stronger. If it finds one, the health score goes down. Belts
within 25% of each other are treated as
matched, because two belts are never identical. The belt view shows what it found, for
example "Belt B has a median of 2.0x belt A's power from 115 to 145 Hz".

Two limits to know about. A gap narrower than 30 Hz may not be caught. And a single large peak
sitting exactly on the edge between two steps can look like an imbalance when it is not.

### Why does the peak table show a difference when two peaks sit at the same frequency?

Shake&Tune measures the height difference by reading belt A's curve at both peak positions,
so two peaks at the same frequency always show 0%. Wobblescope reads each peak from its own
belt. If belt A's peak is five times taller than belt B's, the table now shows that.

### Why does the score only look at the frequencies I tested?

If you swept 5 to 135 Hz, nothing shakes the machine outside that range, so anything measured
there is noise. Shake&Tune includes it, which can lower the similarity and add peaks that
have no partner. Wobblescope scores and finds peaks only inside the swept range. The
graph still shows the whole range.

### What happens with a recording that has no sweep settings?

Imported files usually have none. Wobblescope then reads from 5 Hz upward, which is Klipper's
default starting point. Below that there is usually a slow drift that is not a belt resonance.
Without this, one such bump near 2 Hz could be paired as a "peak" and cause a large and
meaningless difference in the table.

### What happens with a dead or stuck sensor?

If one curve is completely flat, Shake&Tune reports "Unknown mechanical health". Wobblescope
reports a similarity of 0% and "Mechanical issue detected", because a dead sensor is a failed
test. The same applies when a score lands on exactly 0, which Shake&Tune also shows as
"Unknown".

### Why does the number of peaks not change with the maximum frequency?

In Shake&Tune the maximum frequency you choose changes how close two peaks can be before they
merge. Peaks at 50 and 57 Hz show as two with a 100 Hz limit and as one with a 200 Hz limit.
Wobblescope finds the same peaks whatever maximum you choose. It also ignores small bumps that are
only noise on a flat stretch of a curve.

### Why are peaks near the start or end of the range handled differently?

Shake&Tune has a few quirks at the edges of the curve. A peak in the first few points can be
reported at the wrong place, the last stretch of the curve is not searched, and the same peak
can be listed twice. Wobblescope handles all three, so a peak close to the edge shows up where
it is. The same changes apply to the vibrations graph.

### Why are peaks 10 Hz apart paired, and not 11 Hz?

Shake&Tune is meant to pair peaks up to 10 Hz apart, but a small rounding detail in its
comparison makes the limit 11 Hz. Wobblescope uses 10 Hz, as intended.

### Why are the pairs numbered left to right?

Shake&Tune numbers pairs in the order its matching finds them, so pair "A" is not always the
lowest peak. Wobblescope sorts them by frequency, so the table and the graph read the same way.

### Why does a CoreXZ belt test shake more weakly than Shake&Tune's?

The belts of a CoreXZ printer move along Z, and Klipper limits how hard a sweep along Z may
shake by your `max_z_accel`. Wobblescope lets Klipper run the sweep and lowers the strength to
fit that limit, so the printer shakes at the frequencies the settings say. The run page shows
the value, and the `max_accel` and `max_z_accel` that give full strength.

Shake&Tune drives its own moves, which the CoreXZ limit caps without saying so.

## Input shaper graphs

### Why does my spectrogram not fail on a recording with silent stretches?

Shake&Tune cannot draw the spectrogram if the quietest part of the recording is exactly zero,
as with a dead sensor or long still periods. Wobblescope skips the zeros and draws it. A
recording with no signal at all is reported as flat.

### Where does the analysis stop?

Wobblescope scales the analysis to the frequency range you tested. Shake&Tune stops at 200 Hz
unless you change its config, which cuts off a printer that resonates higher.

### Why does the shaper search go above 150 Hz?

Wobblescope searches for shapers up to the end of the frequency range you tested, if that is above
150 Hz. Shake&Tune stops at 150 Hz, so on a stiff printer the best shaper lands on 149.8 Hz and
the real resonance is missed.

### Why does my graph show more peaks than Shake&Tune's?

Wobblescope smooths the spectrum less than Shake&Tune does, so it finds more weak peaks, mostly
above 100 Hz. The thresholds are the same as Shake&Tune's: 5% of the strongest value for a marker
and 12% for one that matters.

### Why does the result warn that the best shaper is at the edge of the range?

Wobblescope warns when the recommended shaper is the highest frequency it tried, because the real
resonance may be higher.

### Why does my input shaper damping ratio differ from Shake&Tune's?

The damping ratio comes from the width of the main resonance peak. Shake&Tune measures that width
at 70% of the peak's height. Wobblescope measures it at 50%.

Wobblescope also stops measuring the width where the spectrum turns up again, by at least a tenth
of the main peak, towards a second peak. Shake&Tune measures both peaks as one wide one.

For a lightly damped resonance the estimate can come out lower than Shake&Tune's. Wobblescope
reads the width from a spectrum made with a longer window when it knows how fast the sweep moved
and the sweep is slow enough, because the usual window broadens a narrow peak and makes the ratio
look too high. A recording without a recorded sweep, such as an imported file, keeps the usual
window.

The different ratio changes the shaper table and the `damping_ratio` lines in the config snippet.

### Why is a shaper in the table with a warning and no numbers?

A shaper's formulas are only valid up to a damping ratio: 0.2 for 3hump_ei and 0.3 for 2hump_ei. A
heavily damped resonance gives an estimated ratio above that. Wobblescope then leaves that shaper
out of the search and lists it with a warning, instead of stopping the whole analysis. A ratio you
enter yourself is not changed, so a shaper that cannot take it is still an error.

## Axes map calibration

### Why does it say "unable to determine" instead of stopping with an error?

When two measured directions turn out to be the same, Shake&Tune's maths cannot finish and
the test ends with an error.
Wobblescope checks for that case first and reports that it cannot decide, with no suggested
`axes_map` line. A wrong suggestion is worse than none.

### What if the sensor never moved?

If every part of the test looks like noise, Shake&Tune still builds a result from that noise.
Wobblescope reports "no motion seen" and gives no suggestion.

### Does it work on a printer where the bed moves in Z?

Yes. On those printers the toolhead sensor records almost nothing during the Z move, so
Shake&Tune can match that move to the X axis and stop. Wobblescope notices when one move is much
weaker than another that claims the same sensor axis, treats the weak one as noise, and works
out the missing axis from the other two.

### Can I test a sensor mounted on the bed?

Yes. Shake&Tune has no support for this. Wobblescope flips the direction of the Y axis for a
bed sensor, and returns a partial result with no suggestion when it cannot work out Z.

### Why does a computed axis not count against the detection confidence?

When one axis is worked out from the other two, Shake&Tune scores its confidence as zero and
averages it in with the two it measured. Two clean readings at 60% then average 40% and raise a
"low detection confidence" warning, because the limit is 50%. Wobblescope averages only the axes it
measured, so the limit applies to what was actually detected.

### Why does it warn that the chip looks mirrored?

A chip that is simply turned one way or another can point in many directions, but it
cannot be a mirror image of itself. When the three moves read as a mirror image,
Shake&Tune quietly turns them into a normal result and shows no sign of it.

Wobblescope still shows the same map, but it adds a warning that the chip looks
mirrored and suggests checking the wiring and mounting. A real printer is not
mirrored, so a mirrored reading usually means a wire is crossed or the chip is
fitted in a way that does not match how it is wired.

### Why does the noise verdict say "Fine" when Shake&Tune says "High"?

Shake&Tune uses two different limits for noise, so its figure and its warning can disagree: at
1500 mm/s² a noise of 400 is called high in the figure and passes the warning. Wobblescope uses
the warning's limit for both. The noise is "Fine" up to 30% of the test acceleration, "High" up
to 60% and "Too high" beyond.

### Why does my axes map read cleaner than in Shake&Tune?

The toolhead settles at a slightly different tilt after a move, so the sensor's resting reading
shifts. Shake&Tune uses one resting reading for the whole move, so that shift can change which
axis, and which sign, the move is read as. Wobblescope measures the resting reading before and
after the move separately. Where there is no rest before the move, it reads it as Shake&Tune does.

### Why is my Z axis taken from gravity?

On a printer whose bed moves in Z, the toolhead sensor barely feels the Z move. Shake&Tune reads
Z from that move anyway, and can end up with the same chip axis twice. Wobblescope takes Z from
gravity instead, when the X and Y moves agree with it and the Z move doesn't contradict it. That Z
is shown as computed.

### Why does my axes map not fail with "Multiple axes have no signal"?

A segment where the sensor feels no move, such as Z on a printer whose bed moves in Z, can still
add up to a large peak velocity from noise and a drifting baseline. Shake&Tune measures the other
axes against that peak, finds two of them too weak and stops with an error. Wobblescope caps each
segment's peak at the peak the move could reach, so a segment without a move counts for no more than
that. A recording that is still unreadable ends as an ambiguous result with the
reasons, not as an error.

### Why does my axes map not warn about an unusual gravity reading?

Shake&Tune judges the sensor's reading of gravity as part of the axes-map check and allows it to
differ from 9.81 m/s² by 20%. Wobblescope judges it once, for every kind of recording, as part of
the chip's capture health, with the same 20% limit. The note appears on the chip with its other
capture notes.

### Why does my chip say its readings rise and fall?

Shake&Tune does not check the sensor. Wobblescope averages the reading over half a second and
warns when its size, which should be steady, varies by more than 1% of its mean. Healthy chips
stay under a quarter of that. A larger variation usually means an unstable supply or wiring, or a
counterfeit chip, and velocities and resonances computed from the recording may be unreliable. The
note shows on the chip, next to any other capture health notes, and the chip is marked degraded.

## Vibrations profile

### Why does the last speed match the maximum I asked for?

Shake&Tune steps up from 2 mm/s and can stop short of your maximum. A maximum of 200 with a
step of 5 ends at 197. Wobblescope always includes the maximum speed.

### What happens when there is no recommended speed range?

Shake&Tune can finish a long test and then end with an error. Wobblescope reports that there
is no recommended speed range.

### Why do my recommended speed and angle ranges end earlier than in Shake&Tune?

Shake&Tune prints and draws each range as if it reached one step beyond its last speed or angle,
except at the very end of the test, where it stops at the last one. Wobblescope uses the same rule
everywhere: a range ends at its last speed or angle, and its average covers the whole range. It
also leaves out a range that covers only a single step, as one step alone is not a
range you can aim for. Your ranges may therefore look slightly narrower, and a very short one may
no longer be listed.

### Why is the motor resonance weighted differently?

Shake&Tune combines the profiles of the two motor directions into one, weighting each by how much
energy the printer shows at that angle. But Shake&Tune reads that energy at the wrong angle.
Wobblescope reads it at each motor's own angle. The resonance frequency stays the same on the
recordings tested, and the damping ratio moves a little.

### Why do my speeds to avoid not change with the speed increment?

Wobblescope smooths the speed curves and looks for peaks over a fixed width in mm/s, so the
speed increment only sets how finely speeds are sampled. Shake&Tune uses a fixed number of points
instead, so its list of speeds to avoid can change with the increment alone.

### Why is the motor resonance a lower frequency than the strongest vibration?

Shake&Tune reports the strongest point of the motor profile as the resonance. When a stronger peak
lies above the top of the analysed range, that point is only the slope of it, so the reported
frequency sits at the edge of the range and changes whenever you change the maximum frequency, and
it has no damping ratio. Wobblescope takes the strongest peak that falls away on both sides inside
the range, and warns when the strongest point reaches the top of the range. If no peak falls away
inside the range it shows the strongest point, as Shake&Tune does.

### Why is the motor profile's damping ratio lower than in Shake&Tune?

Shake&Tune smooths the motor profile over about 31 Hz before it measures the width of the
resonance peak. That widens the peak, so the damping ratio comes out too high, and two nearby
peaks can blend into one. Wobblescope smooths much less. Expect a lower damping ratio, and
sometimes a resonance a few hertz away from Shake&Tune's.

### Why does the vibrations profile change with the frequency range?

The profile opens on 1000 Hz, matching Shake&Tune. It only counts vibration up to the range you
pick. If the printer's strongest vibration lies above it, that vibration is left out, and the motor
resonance, the speeds to avoid and the symmetry all change. A warning under the Frequency range
select appears when more than half of the vibration lies above the range. Pick a higher range to
include it.

### Why is the vibrations energy lower than Shake&Tune's at high speeds?

Shake&Tune records each speed from the start of the run to the end of its moves and uses
all of it, including the acceleration, the deceleration and the turnarounds at the ends of
each pass. The faster the speed, the larger the share of a pass those parts take, so they add
more and more to the energy.

Wobblescope analyses only the part of each pass where the toolhead moves at constant speed.
A speed whose constant-speed stretch is too short for a usable analysis at the chosen stroke
is left out, and the result says up to which speed it analyses. From 100 mm/s up, Wobblescope
lengthens the stroke of a new capture to what one full analysis window needs, as far as the
bed allows, and keeps Shake&Tune's number of passes. Where the bed is too short, the session's
notes list the speeds that get only half a window or none.

### Why does the symmetry figure show 0% when Shake&Tune shows nothing?

The symmetry figure compares the vibration pattern on the two sides of the motors. When the
two sides move in opposite ways, Shake&Tune produces no usable number for it, so the figure
reads as not available. Wobblescope shows 0% for that case instead: the two sides are as
unlike as they can be. The figure always stays between 0% and 100%.

### Why does the vibrations surface never go below zero?

Shake&Tune adds the two motor curves to find the energy of a direction at a speed. Below the
lowest speed it measured, it extends the line through the two lowest points, and the total can
go below zero. Negative energy then distorts the totals and the colour scale.
Wobblescope raises a negative total to zero and leaves every other value as it is.

### Why is a good angle range that crosses 0 degrees shown as one range?

Shake&Tune counts 0 degrees and 360 degrees as two separate directions, even though they
point the same way. A good angle range that crosses that point shows as two ranges, one at the
end of the circle and one at the start.

Wobblescope counts each direction once. A good angle range that crosses 0 degrees shows as
one range, for example "350 to 10 degrees". The angles in between are the quietest directions to
move in, just as with any other good angle range.

### Can I measure more directions than the two motor directions?

Shake&Tune measures the two motor directions and computes every other angle from them.
Wobblescope has an "Angular resolution" setting: motor directions only (the default, which gives
the same result as Shake&Tune), or every 45, 22.5 or 15 degrees. Measured directions are drawn
from their recorded steps and labelled measured; the others are labelled computed, estimated
from the measured ones. A run takes longer in proportion to the number of directions, and
the form shows the estimate before you start.
