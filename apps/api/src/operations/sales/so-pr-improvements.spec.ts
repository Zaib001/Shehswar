import { filterDealersByFuzzyQuery, scoreDealerRecord } from './dealer-search.util';

describe('SO & PR Multi-Keyword Typo-Tolerant Dealer Search', () => {
  const sampleDealers = [
    {
      id: 'dlr-hafiz',
      code: 'SHP-001',
      name: 'Hafiz Traders',
      businessName: 'Hafiz Agro Traders',
      address: 'Main Grain Market Road, Sheikhupura',
      city: 'Sheikhupura',
      territory: {
        code: 'SHP',
        name: 'Sheikhupura',
        zone: {
          name: 'Sheikhupura',
          region: { name: 'Central Punjab' },
        },
        salesOfficer: { firstName: 'Tariq', lastName: 'Mehmood' },
      },
      assignedOfficer: { firstName: 'Tariq', lastName: 'Mehmood' },
    },
    {
      id: 'dlr-sultan',
      code: 'CH-001',
      name: 'Sultan Traders',
      businessName: 'Sultan Kissan Markaz',
      address: 'Adda Kalowal, Chiniot',
      city: 'Chiniot',
      territory: {
        code: 'CH',
        name: 'Chiniot',
        zone: {
          name: 'Faisalabad',
          region: { name: 'Central Punjab' },
        },
        salesOfficer: { firstName: 'Ali', lastName: 'Raza' },
      },
      assignedOfficer: { firstName: 'Ali', lastName: 'Raza' },
    },
  ];

  const requiredQueries = [
    'SHP',
    'Hafiz',
    'Hafiz Traders',
    'SHP Hafiz',
    'SHP Hafiz Traders',
    'Hafiz SHP',
    'Sheikhupura Hafiz',
    'SHP Hafiz Trage',
    'Hafiz Agro',
    'Grain Market Hafiz',
    'Central Punjab Tariq',
  ];

  for (const q of requiredQueries) {
    it(`matches Hafiz Traders for query "${q}"`, () => {
      const results = filterDealersByFuzzyQuery(sampleDealers, q);
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results[0]?.id).toBe('dlr-hafiz');
    });
  }

  it('requires every keyword to match at least one attribute (no unrelated false positives)', () => {
    const results = filterDealersByFuzzyQuery(sampleDealers, 'CH Hafiz');
    expect(results).toHaveLength(0);
  });

  it('ranks exact territory + dealer name matches above partial matches', () => {
    const scoreHafiz = scoreDealerRecord(sampleDealers[0], 'SHP Hafiz');
    const scoreSultan = scoreDealerRecord(sampleDealers[1], 'SHP Hafiz');
    expect(scoreHafiz).toBeGreaterThan(0);
    expect(scoreSultan).toBe(0);
  });
});
