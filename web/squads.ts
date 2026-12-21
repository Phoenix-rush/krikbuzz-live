// Fictional sides for fixture "demo". Keep batting order stable for the simulator.
type Role = 'Batter' | 'Wicketkeeper' | 'All-rounder' | 'Bowler';
type Player = [name: string, role: Role, captain?: boolean];
export const squads: Record<'home' | 'away', Player[]> = {
  home: [
    ['Aarav Sethi', 'Batter', true],
    ['Ishan Verma', 'Batter'],
    ['Kabir Sen', 'Wicketkeeper'],
    ['Rohan Malik', 'Batter'],
    ['Dev Mehta', 'All-rounder'],
    ['Arjun Roy', 'All-rounder'],
    ['Manav Pal', 'All-rounder'],
    ['Sahil Das', 'Bowler'],
    ['Aman Oraon', 'Bowler'],
    ['Nikhil Rao', 'Bowler'],
    ['Varun Sinha', 'Bowler'],
  ],
  away: [
    ['Samar Gill', 'Batter'],
    ['Neil Patil', 'Wicketkeeper'],
    ['Vikram Joshi', 'Batter', true],
    ['Aditya Nair', 'Batter'],
    ['Ravi Desai', 'All-rounder'],
    ['Zain Mirza', 'Batter'],
    ['Yash More', 'All-rounder'],
    ['Aakash Kale', 'Bowler'],
    ['Jay Shahane', 'Bowler'],
    ['Vivek Iyer', 'Bowler'],
    ['Krish Naik', 'Bowler'],
  ],
};
