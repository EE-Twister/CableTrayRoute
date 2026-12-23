# Voltage Drop

The Voltage Drop page checks every cable of the Cable Schedule against its voltage drop limit, by itself and along the path from the source.

## What it uses

| Value | Taken from, in this order |
| --- | --- |
| Length, conductor | Cable Schedule |
| Current | Cable Schedule, saved Load Flow study, Load List |
| Voltage | Cable Schedule, saved Load Flow study, Load List, then the insulation rating as a last resort |
| Phases | Cable Schedule, Load List, then the conductor count or the voltage, else three |
| Power factor | Cable Schedule, else 0.9 |
| Limit for one cable | The voltage drop limit of the design basis on the Dashboard, else 3% |
| Limit for a path of feeder and branch | 5%, or the limit for one cable when that is higher |

Each value on the page has a tag that says where it came from. "Default" marks a value nobody entered. The NEC gives 3% and 5% as advice in informational notes, not as a rule.

## What it shows

- **The answer:** whether the cables are within the limit, the highest drop on a bar with the limit marked, the worst cable, how many cables were checked, and what it means at the load. For a cable that passes it also says how long the same cable could be. The drop grows in step with the length, so 300 ft at 0.36% reaches 3% at 2,500 ft.
- **Where the voltage goes:** one path from the source to the load. The line under it is level at each piece of equipment and falls along each cable. After a cable that couldn't be checked the voltage isn't known, so the line stops there.
- **Every cable against its limit**, worst first. A cable that couldn't be checked has an empty grey bar with the reason.

## Results that leave cables out

The study saves what it could check and says how many cables that is. You can export it, and the file name then holds the count. The Project Report withholds a partial result until every cable and every path is checked.
