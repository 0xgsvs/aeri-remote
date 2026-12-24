// YouTube Music search and browse parsing tests (no network: fetch is stubbed).
import { assert, test } from 'orca/testing'
import {
  fetchBrowse,
  fetchSearch,
  parseAlbumBrowse,
  parseArtistBrowse,
  parseDiscographyBrowse,
  parsePlaylistBrowse,
  parseSearchAlbums,
  parseSearchArtists,
  parseSearchPlaylists,
  parseSearchSongs,
  parseSongsBrowse
} from './search'

function browseRun(text: string, id: string, pageType: string): unknown {
  return {
    text,
    navigationEndpoint: {
      browseEndpoint: {
        browseId: id,
        browseEndpointContextSupportedConfigs: {
          browseEndpointContextMusicConfig: { pageType }
        }
      }
    }
  }
}

function searchResponse(rows: unknown[]): unknown {
  return {
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [{ musicShelfRenderer: { contents: rows } }]
                }
              }
            }
          }
        ]
      }
    }
  }
}

function songRow(options: {
  title: string
  artist?: string
  artistId?: string
  album?: string
  albumId?: string
  duration?: string
  videoId?: string
}): unknown {
  const metaRuns: unknown[] = []
  if (options.artist) {
    metaRuns.push(
      options.artistId
        ? browseRun(options.artist, options.artistId, 'MUSIC_PAGE_TYPE_ARTIST')
        : { text: options.artist }
    )
  }
  if (options.album) {
    if (metaRuns.length > 0) metaRuns.push({ text: ' • ' })
    metaRuns.push(
      options.albumId
        ? browseRun(options.album, options.albumId, 'MUSIC_PAGE_TYPE_ALBUM')
        : { text: options.album }
    )
  }
  if (options.duration) {
    if (metaRuns.length > 0) metaRuns.push({ text: ' • ' })
    metaRuns.push({ text: options.duration })
  }
  return {
    musicResponsiveListItemRenderer: {
      flexColumns: [
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: options.title }] } } },
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: metaRuns } } }
      ],
      ...(options.videoId ? { playlistItemData: { videoId: options.videoId } } : {})
    }
  }
}

function cardRow(options: { title: string; subtitle: string; id: string; pageType: string }): unknown {
  return {
    musicResponsiveListItemRenderer: {
      flexColumns: [
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: options.title }] } } },
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: options.subtitle }] } } }
      ],
      navigationEndpoint: {
        browseEndpoint: {
          browseId: options.id,
          browseEndpointContextSupportedConfigs: {
            browseEndpointContextMusicConfig: { pageType: options.pageType }
          }
        }
      }
    }
  }
}

test('parses song rows with artist/album ids and duration', () => {
  const results = parseSearchSongs(
    searchResponse([
      songRow({
        title: 'Shape of You',
        artist: 'Ed Sheeran',
        artistId: 'UClmXPfaYhXOYsNn_QUyheWQ',
        album: '÷ (Deluxe)',
        albumId: 'MPREb_T5s950Swfdy',
        duration: '3:54',
        videoId: 'xTvyyoF_LZY'
      }),
      songRow({ title: 'Solo Song', artist: 'Some Artist', duration: '2:05', videoId: 'abcdefghijk' })
    ])
  )
  assert.deepEqual(results, [
    {
      id: 'xTvyyoF_LZY',
      title: 'Shape of You',
      artist: 'Ed Sheeran',
      artistId: 'UClmXPfaYhXOYsNn_QUyheWQ',
      album: '÷ (Deluxe)',
      albumId: 'MPREb_T5s950Swfdy',
      duration: 234
    },
    {
      id: 'abcdefghijk',
      title: 'Solo Song',
      artist: 'Some Artist',
      artistId: null,
      album: null,
      albumId: null,
      duration: 125
    }
  ])
})

test('parses album and artist sections, skipping wrong kinds and duplicates', () => {
  const body = searchResponse([
    cardRow({
      title: 'Divide',
      subtitle: 'Album • Ed Sheeran • 2017',
      id: 'MPREb_T5s950Swfdy',
      pageType: 'MUSIC_PAGE_TYPE_ALBUM'
    }),
    cardRow({
      title: 'Ed Sheeran',
      subtitle: 'Artist • 221M monthly audience',
      id: 'UClmXPfaYhXOYsNn_QUyheWQ',
      pageType: 'MUSIC_PAGE_TYPE_ARTIST'
    }),
    cardRow({
      title: 'Shape of You Mix',
      subtitle: 'YouTube Music • 80 songs',
      id: 'VLplaylist',
      pageType: 'MUSIC_PAGE_TYPE_PLAYLIST'
    }),
    cardRow({
      title: 'Duplicate album',
      subtitle: 'Album • Ed Sheeran • 2017',
      id: 'MPREb_T5s950Swfdy',
      pageType: 'MUSIC_PAGE_TYPE_ALBUM'
    })
  ])
  assert.deepEqual(parseSearchAlbums(body), [
    { id: 'MPREb_T5s950Swfdy', title: 'Divide', subtitle: 'Album • Ed Sheeran • 2017' }
  ])
  assert.deepEqual(parseSearchArtists(body), [
    {
      id: 'UClmXPfaYhXOYsNn_QUyheWQ',
      title: 'Ed Sheeran',
      subtitle: 'Artist • 221M monthly audience'
    }
  ])
  assert.deepEqual(parseSearchPlaylists(body), [
    { id: 'VLplaylist', title: 'Shape of You Mix', subtitle: 'YouTube Music • 80 songs' }
  ])
})

test('fetchSearch requests songs, albums, artists and playlists in parallel', async () => {
  const calls: { url: string; body: Record<string, unknown> }[] = []
  const fakeFetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    calls.push({ url: String(url), body })
    const params = String(body.params || '')
    if (params.includes('EgWKAQII')) {
      return new Response(
        JSON.stringify(
          searchResponse([
            songRow({
              title: 'Shape of You',
              artist: 'Ed Sheeran',
              artistId: 'UClmXPfaYhXOYsNn_QUyheWQ',
              album: 'Shape of You',
              albumId: 'MPREb_Y8THSupSgRO',
              duration: '3:54',
              videoId: 'xTvyyoF_LZY'
            })
          ])
        ),
        { status: 200 }
      )
    }
    if (params.includes('EgWKAQIY')) {
      return new Response(
        JSON.stringify(
          searchResponse([
            cardRow({
              title: 'Divide',
              subtitle: 'Album • Ed Sheeran • 2017',
              id: 'MPREb_T5s950Swfdy',
              pageType: 'MUSIC_PAGE_TYPE_ALBUM'
            })
          ])
        ),
        { status: 200 }
      )
    }
    if (params.includes('EgeK')) {
      return new Response(
        JSON.stringify(
          searchResponse([
            cardRow({
              title: 'Shape of You Mix',
              subtitle: 'YouTube Music • 80 songs',
              id: 'VLplaylist',
              pageType: 'MUSIC_PAGE_TYPE_PLAYLIST'
            })
          ])
        ),
        { status: 200 }
      )
    }
    return new Response(
      JSON.stringify(
        searchResponse([
          cardRow({
            title: 'Ed Sheeran',
            subtitle: 'Artist',
            id: 'UClmXPfaYhXOYsNn_QUyheWQ',
            pageType: 'MUSIC_PAGE_TYPE_ARTIST'
          })
        ])
      ),
      { status: 200 }
    )
  }) as typeof fetch

  const result = await fetchSearch({ query: '  shape of you  ' }, fakeFetch)
  assert.equal(result.error, null)
  assert.equal(result.query, 'shape of you')
  assert.equal(calls.length, 4)
  assert.ok(calls.every((call) => call.url.includes('/search?prettyPrint=false')))
  assert.ok(calls.every((call) => call.body.query === 'shape of you'))
  assert.equal(result.songs.length, 1)
  assert.equal(result.songs[0].artistId, 'UClmXPfaYhXOYsNn_QUyheWQ')
  assert.equal(result.songs[0].albumId, 'MPREb_Y8THSupSgRO')
  assert.equal(result.albums.length, 1)
  assert.equal(result.albums[0].title, 'Divide')
  assert.equal(result.artists.length, 1)
  assert.equal(result.artists[0].title, 'Ed Sheeran')
  assert.equal(result.playlists.length, 1)
  assert.equal(result.playlists[0].title, 'Shape of You Mix')
})

test('fetchSearch reports total failure and skips empty queries', async () => {
  const empty = await fetchSearch({ query: '   ' })
  assert.deepEqual(empty, { query: '', songs: [], albums: [], artists: [], playlists: [], error: null })
  const failing = (async () => new Response('nope', { status: 503 })) as typeof fetch
  const failed = await fetchSearch({ query: 'test' }, failing)
  assert.equal(failed.songs.length, 0)
  assert.match(failed.error || '', /Could not reach YouTube Music/)
})

test('parses an album page with header and tracks', () => {
  const body = {
    header: {
      musicResponsiveHeaderRenderer: {
        title: { runs: [{ text: '÷ (Deluxe)' }] },
        subtitle: { runs: [{ text: 'Album' }, { text: ' • ' }, { text: '2017' }] },
        straplineTextOne: {
          runs: [browseRun('Ed Sheeran', 'UClmXPfaYhXOYsNn_QUyheWQ', 'MUSIC_PAGE_TYPE_ARTIST')]
        }
      }
    },
    contents: {
      singleColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              flexColumns: [
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: 'Eraser' }] }
                                  }
                                },
                                { musicResponsiveListItemFlexColumnRenderer: { text: {} } },
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: '71M plays' }] }
                                  }
                                }
                              ],
                              fixedColumns: [
                                {
                                  musicResponsiveListItemFixedColumnRenderer: {
                                    text: { runs: [{ text: '3:48' }] }
                                  }
                                }
                              ],
                              playlistItemData: { videoId: 'OjGrcJ4lZCc' }
                            }
                          }
                        ]
                      }
                    }
                  ]
                }
              }
            }
          }
        ]
      }
    }
  }
  const album = parseAlbumBrowse(body, 'MPREb_T5s950Swfdy')
  assert.equal(album.title, '÷ (Deluxe)')
  assert.equal(album.subtitle, 'Album • 2017')
  assert.equal(album.artist, 'Ed Sheeran')
  assert.equal(album.artistId, 'UClmXPfaYhXOYsNn_QUyheWQ')
  assert.deepEqual(album.tracks, [
    {
      id: 'OjGrcJ4lZCc',
      title: 'Eraser',
      artist: 'Ed Sheeran',
      artistId: 'UClmXPfaYhXOYsNn_QUyheWQ',
      album: '÷ (Deluxe)',
      albumId: 'MPREb_T5s950Swfdy',
      duration: 228
    }
  ])
})

test('parses an artist page top songs, albums and show-all songs link', () => {
  const topSong = {
    musicResponsiveListItemRenderer: {
      flexColumns: [
        {
          musicResponsiveListItemFlexColumnRenderer: {
            text: { runs: [{ text: 'Shape of You' }] }
          }
        },
        {
          musicResponsiveListItemFlexColumnRenderer: {
            text: {
              runs: [
                browseRun('Ed Sheeran', 'UClmXPfaYhXOYsNn_QUyheWQ', 'MUSIC_PAGE_TYPE_ARTIST')
              ]
            }
          }
        },
        {
          musicResponsiveListItemFlexColumnRenderer: {
            text: { runs: [{ text: '9.6B plays' }] }
          }
        },
        {
          musicResponsiveListItemFlexColumnRenderer: {
            text: {
              runs: [
                browseRun('Shape of You', 'MPREb_Y8THSupSgRO', 'MUSIC_PAGE_TYPE_ALBUM')
              ]
            }
          }
        }
      ],
      playlistItemData: { videoId: 'xTvyyoF_LZY' }
    }
  }
  const body = {
    header: { musicImmersiveHeaderRenderer: { title: { runs: [{ text: 'Ed Sheeran' }] } } },
    contents: {
      musicShelfRenderer: {
        title: {
          runs: [
            {
              text: 'Top songs',
              navigationEndpoint: {
                browseEndpoint: {
                  browseId: 'VLsongs',
                  params: 'ggMCCAI%3D',
                  browseEndpointContextSupportedConfigs: {
                    browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_PLAYLIST' }
                  }
                }
              }
            }
          ]
        },
        contents: [topSong]
      },
      musicCarouselShelfRenderer: {
        header: {
          musicCarouselShelfBasicHeaderRenderer: {
            title: { runs: [{ text: 'Albums' }] },
            moreContentButton: {
              buttonRenderer: {
                navigationEndpoint: {
                  browseEndpoint: {
                    browseId: 'MPADdiscography',
                    params: 'ggMIegYIARoCAQI%3D',
                    browseEndpointContextSupportedConfigs: {
                      browseEndpointContextMusicConfig: {
                        pageType: 'MUSIC_PAGE_TYPE_ARTIST_DISCOGRAPHY'
                      }
                    }
                  }
                }
              }
            }
          }
        },
        contents: [
          {
            musicTwoRowItemRenderer: {
              title: { runs: [{ text: '÷ (Deluxe)' }] },
              subtitle: { runs: [{ text: '2017' }] },
              navigationEndpoint: {
                browseEndpoint: {
                  browseId: 'MPREb_T5s950Swfdy',
                  browseEndpointContextSupportedConfigs: {
                    browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ALBUM' }
                  }
                }
              }
            }
          }
        ]
      }
    }
  }
  const artist = parseArtistBrowse(body, 'UClmXPfaYhXOYsNn_QUyheWQ')
  assert.equal(artist.title, 'Ed Sheeran')
  assert.equal(artist.kind, 'artist')
  assert.equal(artist.tracks.length, 1)
  assert.equal(artist.tracks[0].artistId, 'UClmXPfaYhXOYsNn_QUyheWQ')
  assert.equal(artist.tracks[0].albumId, 'MPREb_Y8THSupSgRO')
  assert.deepEqual(artist.allSongs, { id: 'VLsongs', params: 'ggMCCAI%3D' })
  assert.deepEqual(artist.albumSections, [
    {
      title: 'Albums',
      items: [{ id: 'MPREb_T5s950Swfdy', title: '÷ (Deluxe)', subtitle: '2017' }],
      more: { id: 'MPADdiscography', params: 'ggMIegYIARoCAQI%3D' }
    }
  ])
  const songs = parseSongsBrowse(
    { header: { musicHeaderRenderer: { title: { runs: [{ text: 'Top songs' }] } } }, contents: { musicPlaylistShelfRenderer: { contents: [topSong] } } },
    'VLsongs'
  )
  assert.equal(songs.kind, 'songs')
  assert.equal(songs.title, 'Top songs')
  assert.equal(songs.tracks.length, 1)
  const discography = parseDiscographyBrowse(
    {
      header: { musicHeaderRenderer: { title: { runs: [{ text: 'Ed Sheeran' }] } } },
      contents: {
        musicTwoRowItemRenderer: {
          title: { runs: [{ text: '÷ (Deluxe)' }] },
          subtitle: { runs: [{ text: 'Album • 2017' }] },
          navigationEndpoint: {
            browseEndpoint: {
              browseId: 'MPREb_T5s950Swfdy',
              browseEndpointContextSupportedConfigs: {
                browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ALBUM' }
              }
            }
          }
        }
      }
    },
    'MPADdiscography'
  )
  assert.equal(discography.kind, 'discography')
  assert.equal(discography.title, 'Ed Sheeran')
  assert.deepEqual(discography.albumSections[0].items, [
    { id: 'MPREb_T5s950Swfdy', title: '÷ (Deluxe)', subtitle: 'Album • 2017' }
  ])
})

test('parses a playlist page with header and tracks', () => {
  const body = {
    header: {
      musicResponsiveHeaderRenderer: {
        title: { runs: [{ text: 'Shape of You Mix' }] },
        subtitle: { runs: [{ text: 'Playlist' }, { text: ' • ' }, { text: '2026' }] },
        secondSubtitle: { runs: [{ text: '80 songs' }, { text: ' • ' }, { text: '5 hours' }] }
      }
    },
    contents: {
      musicPlaylistShelfRenderer: {
        contents: [
          {
            musicResponsiveListItemRenderer: {
              flexColumns: [
                {
                  musicResponsiveListItemFlexColumnRenderer: {
                    text: { runs: [{ text: 'Iris' }] }
                  }
                },
                {
                  musicResponsiveListItemFlexColumnRenderer: {
                    text: {
                      runs: [
                        browseRun('The Goo Goo Dolls', 'UCgoo', 'MUSIC_PAGE_TYPE_ARTIST')
                      ]
                    }
                  }
                },
                { musicResponsiveListItemFlexColumnRenderer: { text: {} } }
              ],
              fixedColumns: [
                {
                  musicResponsiveListItemFixedColumnRenderer: {
                    text: { runs: [{ text: '3:36' }] }
                  }
                }
              ],
              playlistItemData: { videoId: 'NdYWuo9OFAw' }
            }
          }
        ]
      }
    }
  }
  const playlist = parsePlaylistBrowse(body, 'VLplaylist')
  assert.equal(playlist.kind, 'playlist')
  assert.equal(playlist.title, 'Shape of You Mix')
  assert.match(playlist.subtitle || '', /Playlist • 2026 · 80 songs/)
  assert.equal(playlist.tracks.length, 1)
  assert.equal(playlist.tracks[0].id, 'NdYWuo9OFAw')
  assert.equal(playlist.tracks[0].artistId, 'UCgoo')
  assert.equal(playlist.tracks[0].duration, 216)
})

test('fetchBrowse posts a browseId and reports errors', async () => {
  let seenUrl = ''
  let seenBody: Record<string, unknown> = {}
  const fakeFetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    seenUrl = String(url)
    seenBody = JSON.parse(String(init?.body)) as Record<string, unknown>
    return new Response(
      JSON.stringify({ header: { musicImmersiveHeaderRenderer: { title: { runs: [{ text: 'Artist' }] } } }, contents: {} }),
      { status: 200 }
    )
  }) as typeof fetch
  const result = await fetchBrowse({ kind: 'artist', id: 'UC123' }, fakeFetch)
  assert.equal(result.error, null)
  assert.equal(seenUrl, 'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false')
  assert.equal(seenBody.browseId, 'UC123')
  const failing = (async () => new Response('no', { status: 500 })) as typeof fetch
  const failed = await fetchBrowse({ kind: 'album', id: 'MPREb_x' }, failing)
  assert.match(failed.error || '', /Could not load this album/)
})
